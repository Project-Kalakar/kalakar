import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ContractRegistry,
  PROVENANCE_DESK,
  PROVENANCE_PAGE,
  type NewGiRegistration,
  type ProvenanceContract,
  type ProvenancePageContract,
  type RunningModule,
} from '@kalakar/contracts';
import { constraintOf, createPool, transaction } from '@kalakar/db';
import {
  AssetApproved,
  AssetWithdrawn,
  BatchDispatched,
  ItemDispatched,
  ItemReceived,
  PieceCreated,
  PieceReadyReported,
  PublicProfileChanged,
  QCFailed,
  QCPassed,
  rfc3339,
  type EnvelopeDraft,
} from '@kalakar/events';
import { newId, newUuidV7, parseDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { Consumer } from '@kalakar/outbox';
import {
  NotPermitted,
  needsElevation,
  type AccessRequest,
  type Caller,
  type Decision,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { appendLink, chainOf, recomputeOnRace } from '../../src/application/append.js';
import { rowHash } from '../../src/domain/chain.js';
import { referenceHolds } from '../../src/domain/reference.js';
import { PROVENANCE } from '../../src/index.js';

// Provenance (tasks 1.40–1.44, DM-07): every person, piece, maker and registration here is
// invented, and every GI code is a labelled synthetic one (decision 0061).
const DATABASE = 'kalakar_provenance';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const coordinator = person();
const verifier = person();
/** Not a test account. */
const real = person();
let denied: Permission | undefined;
let asked: AccessRequest[] = [];

const cluster = newUuidV7();
const craft = toDisplayId('craft', newId('craft'));
const otherCraft = toDisplayId('craft', newId('craft'));

let database: TestPostgres | undefined;
let running: RunningModule | undefined;
let desk: ProvenanceContract;
let page: ProvenancePageContract;

const consumerOf = (group: string): Consumer => {
  const found = running?.consumers?.find((c) => c.group === group);
  if (found === undefined) throw new Error(`no consumer ${group}`);
  return found;
};
const delivered = (draft: EnvelopeDraft) => ({ ...draft, recorded_at: rfc3339(new Date()) });
const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];
const context = (synthetic = true) => ({
  actor: coordinator.actor,
  correlationId: coordinator.correlationId,
  isSynthetic: synthetic,
});

beforeAll(async () => {
  database = await startPostgres(['DM-07']);
  const connection = database.connection(DATABASE, `${DATABASE}_app`);
  const contracts = new ContractRegistry();
  contracts.bind(ACCESS, {
    evaluate: (request) => {
      asked.push(request);
      const { caller, permission } = request;
      if (![coordinator, verifier, real].some((p) => p.actor === caller.actor)) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      if (permission === denied) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      return Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: {
            actor: caller.actor,
            correlationId: caller.correlationId,
            isSynthetic: caller.actor !== real.actor,
          },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation: needsElevation(request)
            ? { kind: 'step_up', elevationId: caller.sessionId }
            : { kind: 'none' },
        },
      });
    },
  });
  running = await PROVENANCE.start({
    env: {
      KLK_PG_HOST: connection.host,
      KLK_PG_PORT: String(connection.port),
      KLK_PG_TRUST: 'true',
    },
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  desk = contracts.resolve(PROVENANCE_DESK);
  page = contracts.resolve(PROVENANCE_PAGE);
}, 120_000);

afterAll(async () => {
  await running?.stop?.();
  await database?.stop();
});

/** A piece is created in SVC-03: what Provenance receives, and the piece's display ID. */
function pieceCreated(options: { artisan?: string; craft?: string; synthetic?: boolean } = {}): {
  piece: string;
  event: ReturnType<typeof delivered>;
} {
  const piece = toDisplayId('piece', newId('piece'));
  const event = delivered(
    PieceCreated.create({
      aggregateId: piece,
      context: context(options.synthetic),
      payload: {
        piece_ref: piece,
        artisan_ref: options.artisan ?? toDisplayId('artisan', newId('artisan')),
        craft_ref: options.craft ?? craft,
        cluster_ref: cluster,
        stock_posture: 'village_held',
        location: 'with_artisan',
        hold_rule: null,
        hold_rule_version: null,
      },
    }),
  );
  return { piece, event };
}

async function started(options: Parameters<typeof pieceCreated>[0] = {}): Promise<string> {
  const { piece, event } = pieceCreated(options);
  expect(await consumerOf('provenance.chain_genesis').handle(event)).toBe('handled');
  return piece;
}

/** The internal key behind a display ID: the chain is keyed by the piece's. */
const idOf = (display: string) => parseDisplayId(display).id;

const outboxOf = async (aggregate: string) =>
  sql(
    `SELECT event_type, envelope -> 'payload' AS payload, envelope ->> 'actor' AS actor
       FROM app.outbox WHERE aggregate_id = $1 ORDER BY outbox_id`,
    [aggregate],
  );

describe('a piece’s record begins (1.40, 1.41)', () => {
  it('mints a checksummed reference and the genesis link once, and says so', async () => {
    const { piece, event } = pieceCreated();
    const genesis = consumerOf('provenance.chain_genesis');
    expect(await genesis.handle(event)).toBe('handled');
    expect(await genesis.handle(event)).toBe('duplicate');
    const view = await desk.viewProvenance(coordinator, piece);
    expect(asked.at(-1)).toMatchObject({
      permission: 'provenance.view',
      scope: { cluster, craft: idOf(craft) },
    });
    expect(referenceHolds(view.verificationRef)).toBe(true);
    // The database's own check symbol agrees with the one minted here.
    expect(
      await sql('SELECT app.crockford_checksum_holds($1) AS holds', [view.verificationRef]),
    ).toEqual([{ holds: true }]);
    expect(view).toMatchObject({
      piece,
      chain: expect.stringMatching(/^prov_[0-7]/) as unknown,
      brokenAt: null,
      giClaims: [],
      links: [
        {
          seq: 1,
          type: 'PieceRegistered',
          actor: coordinator.actor,
          onBehalfOf: null,
          confidence: 'confirmed',
          reasonCode: null,
          asset: null,
          occurredAt: new Date(event.occurred_at),
        },
      ],
    });
    // The genesis names the upstream event, so a second append from it is refused by the index.
    expect(
      await sql('SELECT source_event_id FROM app.provenance_event WHERE piece_id = $1', [
        idOf(piece),
      ]),
    ).toEqual([{ source_event_id: event.event_id }]);
    const events = await outboxOf(view.chain);
    expect(events).toEqual([
      {
        event_type: 'VerificationReferenceMinted',
        actor: 'system:provenance.recorder',
        payload: {
          piece_ref: piece,
          chain_ref: view.chain,
          verification_ref: view.verificationRef,
          minted_at: rfc3339(view.mintedAt),
        },
      },
      {
        event_type: 'ProvenanceRecorded',
        actor: 'system:provenance.recorder',
        payload: {
          piece_ref: piece,
          provenance_event_type: 'PieceRegistered',
          chain_seq: 1,
          occurred_at: event.occurred_at,
          reason_code: null,
        },
      },
    ]);
    // Caused by the piece's event, under the recorder's own machine permission.
    expect(
      await sql(
        `SELECT envelope ->> 'causation_id' AS cause, envelope -> 'payload' ->> 'permission_used' AS p,
                envelope -> 'payload' ->> 'action' AS action
           FROM app.outbox WHERE event_type = 'AuditRecorded'
            AND envelope -> 'payload' ->> 'entity_id' = $1`,
        [view.chain],
      ),
    ).toEqual([
      {
        cause: toDisplayId('evt', event.event_id as Id<'evt'>),
        p: 'provenance.record',
        action: 'link_recorded',
      },
    ]);
  });

  it('writes the hash both implementations agree on, and the database refuses any other', async () => {
    const piece = await started();
    const header = await chainOf(createPool(conn()), idOf(piece));
    if (header === undefined) throw new Error('no chain');
    const [stored] = await sql(
      `SELECT row_hash, actor, occurred_at FROM app.provenance_event WHERE piece_id = $1`,
      [header.pieceId],
    );
    const expected = rowHash(null, {
      pieceId: header.pieceId,
      chainSeq: 1,
      eventType: 'PieceRegistered',
      reasonCode: null,
      actor: String(stored?.['actor']),
      onBehalfOf: null,
      artisanId: header.artisanId,
      craftId: header.craftId,
      artisanNameToken: null,
      assetRef: null,
      observationConfidence: 'confirmed',
      occurredAt: stored?.['occurred_at'] as Date,
    });
    expect(stored?.['row_hash']).toEqual(expected);
    // A row whose stated hash is not its own is refused by name.
    await expect(
      sql(
        `INSERT INTO app.provenance_event (provenance_event_id, piece_id, chain_seq, event_type,
           actor, prev_row_hash, row_hash, occurred_at, artisan_id, craft_id, type_is_genesis,
           type_is_field_observed, type_requires_reason, type_requires_asset)
         VALUES ($1, $2, 2, 'DispatchedToBuyer', 'system:a.b', $3, $4, now(), $5, $6, false, false,
                 false, false)`,
        [newUuidV7(), header.pieceId, expected, Buffer.alloc(32), header.artisanId, header.craftId],
      ),
    ).rejects.toThrow('KLK.CHAIN_HASH_MISMATCH');
  });

  it('runs an append that lost a race again from the new tip, never blind', async () => {
    const maker = toDisplayId('artisan', newId('artisan'));
    const piece = await started({ artisan: maker });
    if (database === undefined) throw new Error('Expected the database');
    const pool = createPool(conn());
    const header = await chainOf(pool, idOf(piece));
    if (header === undefined) throw new Error('no chain');
    // Another append takes position 2 and holds it uncommitted while the consumer's starts.
    const held = Promise.withResolvers<undefined>();
    const racing = held.promise.then(() =>
      consumerOf('provenance.making_recorded').handle(workInProgress(piece)),
    );
    try {
      await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
        await appendLink(
          tx,
          header,
          {
            eventType: 'DispatchedToBuyer',
            reasonCode: null,
            actor: verifier.actor,
            onBehalfOf: null,
            assetRef: null,
            occurredAt: new Date(),
            device: null,
            sourceEventId: null,
            supersedesEventId: null,
            payload: {},
          },
          context(),
        );
        held.resolve(undefined);
        for (let blocked = 0; blocked < 1;) {
          const [row] = await sql(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          );
          blocked = Number(row?.['n']);
        }
      });
      expect(await racing).toBe('handled');
    } finally {
      await pool.end();
    }
    const view = await desk.viewProvenance(coordinator, piece);
    expect(view.links.map(({ seq, type }) => [seq, type])).toEqual([
      [1, 'PieceRegistered'],
      [2, 'DispatchedToBuyer'],
      [3, 'MakingRecorded'],
    ]);
    expect(view.brokenAt).toBeNull();
  });

  it('names the first position that stops adding up when a row is rewritten behind the guards', async () => {
    const piece = await started();
    const making = consumerOf('provenance.making_recorded');
    await making.handle(workInProgress(piece));
    await making.handle(workInProgress(piece));
    const registration = await desk.recordGiRegistration(coordinator, registrationOf());
    const submission = {
      claim: newUuidV7(),
      piece,
      registration: registration.registration,
      basis: 'GI.SYNTHETIC_BASIS',
    };
    const pending = await desk.claimGi(coordinator, submission);
    expect((await desk.viewProvenance(coordinator, piece)).brokenAt).toBeNull();
    // Simulate damage on the disposable database only, restoring guards before reading.
    const id = idOf(piece);
    const [partition] = await sql(
      `SELECT tableoid::regclass::text AS t FROM app.provenance_event WHERE piece_id = $1 LIMIT 1`,
      [id],
    );
    const table = String(partition?.['t']);
    async function damage(statement: string) {
      await sql(`ALTER TABLE app.provenance_event DISABLE TRIGGER provenance_event_ao`);
      try {
        await sql(`ALTER TABLE ${table} DISABLE TRIGGER ${table.replace('app.', '')}_ao`);
        await sql(statement, [id]);
      } finally {
        await sql(`ALTER TABLE app.provenance_event ENABLE ALWAYS TRIGGER provenance_event_ao`);
        await sql(`ALTER TABLE ${table} ENABLE ALWAYS TRIGGER ${table.replace('app.', '')}_ao`);
      }
    }
    await damage(`UPDATE app.provenance_event SET actor = 'system:someone.else'
        WHERE piece_id = $1 AND chain_seq = 2`);
    expect((await desk.viewProvenance(coordinator, piece)).brokenAt).toBe(2);
    const decision = {
      decisionId: newUuidV7(),
      claim: pending.claim,
      decision: 'verified' as const,
      reasonCode: null,
    };
    await expect(desk.decideGiClaim(verifier, decision)).rejects.toMatchObject({
      code: 'PROVENANCE.CHAIN_BROKEN',
    });
    expect((await desk.viewProvenance(coordinator, piece)).giClaims).toEqual([pending]);
    await desk.decideGiClaim(verifier, {
      ...decision,
      decision: 'refused',
      reasonCode: 'GI.SYNTHETIC_REFUSAL',
    });
    await damage('DELETE FROM app.provenance_event WHERE piece_id = $1 AND chain_seq = 2');
    expect((await desk.viewProvenance(coordinator, piece)).brokenAt).toBe(2);
    await expect(
      desk.claimGi(coordinator, { ...submission, claim: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.CHAIN_BROKEN' });
    await damage('DELETE FROM app.provenance_event WHERE piece_id = $1');
    expect(await desk.viewProvenance(coordinator, piece)).toMatchObject({ brokenAt: 1, links: [] });
  });

  it('is not shown before it begins, nor to another kind of account, nor without the permission', async () => {
    const { piece } = pieceCreated();
    asked = [];
    await expect(desk.viewProvenance(coordinator, piece)).rejects.toMatchObject({
      code: 'PROVENANCE.NOT_YET',
    });
    // Asked first, so "not yet" tells nothing to someone who may not see provenance at all.
    expect(asked).toEqual([expect.objectContaining({ permission: 'provenance.view' })]);
    const shown = await started();
    const byPiece = await desk.viewProvenance(coordinator, shown);
    const code = byPiece.verificationRef;
    const grouped = code.slice(0, 4).toLowerCase() + '-' + code.slice(4, 8) + ' ' + code.slice(8);
    expect(await desk.viewProvenance(coordinator, grouped)).toEqual(byPiece);
    expect(asked.at(-1)).toMatchObject({
      permission: 'provenance.view',
      scope: { cluster, craft: idOf(craft) },
    });
    await expect(desk.viewProvenance(real, code)).rejects.toMatchObject({
      code: 'PROVENANCE.UNKNOWN_PIECE',
    });
    await expect(desk.viewProvenance(real, shown)).rejects.toMatchObject({
      code: 'PROVENANCE.UNKNOWN_PIECE',
    });
    denied = 'provenance.view';
    try {
      await expect(desk.viewProvenance(coordinator, shown)).rejects.toBeInstanceOf(NotPermitted);
      await expect(desk.viewProvenance(coordinator, code)).rejects.toBeInstanceOf(NotPermitted);
      await expect(desk.viewProvenance(coordinator, 'invalid')).rejects.toBeInstanceOf(
        NotPermitted,
      );
      await expect(desk.listGiClaims(coordinator)).rejects.toBeInstanceOf(NotPermitted);
      await expect(desk.viewProvenance(coordinator, piece)).rejects.toBeInstanceOf(NotPermitted);
    } finally {
      denied = undefined;
    }
    await expect(desk.viewProvenance(coordinator, 'piece_nonsense')).rejects.toMatchObject({
      code: 'PROVENANCE.UNKNOWN_PIECE',
    });
  });
});

function workInProgress(
  piece: string,
  usage: 'work_in_progress' | 'piece_primary' = 'work_in_progress',
) {
  const asset = toDisplayId('asset', newId('asset'));
  return delivered(
    AssetApproved.create({
      aggregateId: asset,
      context: { ...context(), actor: verifier.actor },
      payload: {
        usage,
        subject_kind: 'piece',
        subject_id: idOf(piece),
        cdn_prefix: `pub/${newUuidV7()}/`,
        profiles: ['card'],
      },
    }),
  );
}

function conn() {
  if (database === undefined) throw new Error('Expected the database');
  return database.connection(DATABASE, `${DATABASE}_app`);
}

describe('pictures of the making (DM-07 §08, T-07.10)', () => {
  it('records an approved work-in-progress picture, ignores other usages, and withholds a withdrawn one', async () => {
    const piece = await started();
    const making = consumerOf('provenance.making_recorded');
    const approved = workInProgress(piece);
    const primary = workInProgress(piece, 'piece_primary');
    expect(await making.handle(approved)).toBe('handled');
    expect(await making.handle(approved)).toBe('duplicate');
    expect(await making.handle(primary)).toBe('handled');
    const view = await desk.viewProvenance(coordinator, piece);
    expect(view.links.map(({ type, asset, actor }) => [type, asset, actor])).toEqual([
      ['PieceRegistered', null, coordinator.actor],
      ['MakingRecorded', approved.aggregate_id, verifier.actor],
    ]);
    const withdrawn = delivered(
      AssetWithdrawn.create({
        aggregateId: approved.aggregate_id,
        context: context(),
        payload: {
          usage: 'work_in_progress',
          subject_kind: 'piece',
          subject_id: idOf(piece),
          reason_code: 'MEDIA.CONSENT_WITHDRAWN',
        },
      }),
    );
    const withholding = consumerOf('provenance.withheld_assets');
    expect(await withholding.handle(withdrawn)).toBe('handled');
    expect(await withholding.handle(withdrawn)).toBe('duplicate');
    const shown = await page.verify(view.verificationRef);
    expect(shown?.making).toEqual([{ seq: 2, asset: approved.aggregate_id, shown: false }]);
    // The chain is exactly as it was.
    expect(await desk.viewProvenance(coordinator, piece)).toEqual(view);
  });

  it('waits for a chain that has not begun: the event is not lost and nothing is written', async () => {
    const { piece, event } = pieceCreated();
    const early = workInProgress(piece);
    const making = consumerOf('provenance.making_recorded');
    await expect(making.handle(early)).rejects.toMatchObject({ code: 'PROVENANCE.NO_CHAIN' });
    expect(await consumerOf('provenance.chain_genesis').handle(event)).toBe('handled');
    expect(await making.handle(early)).toBe('handled');
    expect((await desk.viewProvenance(coordinator, piece)).links).toHaveLength(2);
  });
});

function profile(
  maker: string,
  payload: Parameters<typeof PublicProfileChanged.create>[0]['payload'],
) {
  return delivered(
    PublicProfileChanged.create({ aggregateId: maker, context: context(), payload }),
  );
}

describe('the maker, as they agreed to be shown (1.43, DM-07 §08)', () => {
  it('shows consented fields, withholds every chain of theirs at once, and only moves forward', async () => {
    const maker = toDisplayId('artisan', newId('artisan'));
    const first = await started({ artisan: maker });
    const second = await started({ artisan: maker });
    const project = consumerOf('provenance.maker_projection');
    const shown = {
      public_display_name: 'Synthetic Maker',
      public_village: 'Synthetic village',
      public_story: 'Synthetic story',
    };
    expect(
      await project.handle(profile(maker, { ...shown, consent_seq: 3, withheld_reason: null })),
    ).toBe('handled');
    const reference = (await desk.viewProvenance(coordinator, first)).verificationRef;
    expect((await page.verify(reference))?.maker).toEqual({
      kind: 'shown',
      displayName: 'Synthetic Maker',
      village: 'Synthetic village',
      story: 'Synthetic story',
    });
    const withdrawal = profile(maker, {
      public_display_name: null,
      public_village: null,
      public_story: null,
      consent_seq: 4,
      withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
    });
    expect(await project.handle(withdrawal)).toBe('handled');
    expect(await project.handle(withdrawal)).toBe('duplicate');
    for (const piece of [first, second]) {
      const view = await desk.viewProvenance(coordinator, piece);
      expect(view.links.at(-1)).toMatchObject({
        seq: 2,
        type: 'MakerIdentityWithheld',
        reasonCode: 'PRIVACY.CONSENT_WITHDRAWN',
        actor: coordinator.actor,
      });
      expect(view.brokenAt).toBeNull();
    }
    const withheld = await page.verify(reference);
    expect(withheld?.maker).toEqual({ kind: 'withheld', reason: 'PRIVACY.CONSENT_WITHDRAWN' });
    expect(withheld?.history.map(({ type }) => type)).toEqual(['MakerIdentityWithheld']);
    // Nothing of the person is on the chain: no name, no token, only that the page changed.
    expect(
      await sql(
        `SELECT count(*)::int AS n FROM app.provenance_event
          WHERE artisan_name_token IS NOT NULL OR payload::text LIKE '%Synthetic%'`,
      ),
    ).toEqual([{ n: 0 }]);
    // A change made under an older consent, or a version-1 message with none, changes nothing.
    for (const stale of [
      profile(maker, { ...shown, consent_seq: 3, withheld_reason: null }),
      profile(maker, shown),
    ]) {
      expect(await project.handle(stale)).toBe('handled');
      expect((await page.verify(reference))?.maker.kind).toBe('withheld');
    }
    // Erased later: the same sentence, the reason moves on, and no second link.
    expect(
      await project.handle(
        profile(maker, {
          public_display_name: null,
          public_village: null,
          public_story: null,
          consent_seq: 4,
          withheld_reason: 'PRIVACY.ERASED',
        }),
      ),
    ).toBe('handled');
    expect((await page.verify(reference))?.maker).toEqual({
      kind: 'withheld',
      reason: 'PRIVACY.ERASED',
    });
    expect((await desk.viewProvenance(coordinator, first)).links).toHaveLength(2);
  });

  it('shows no maker block for a maker never shown, and withholds nothing it never had', async () => {
    const maker = toDisplayId('artisan', newId('artisan'));
    const piece = await started({ artisan: maker });
    const project = consumerOf('provenance.maker_projection');
    expect(
      await project.handle(
        profile(maker, {
          public_display_name: null,
          public_village: null,
          public_story: null,
          consent_seq: 0,
          withheld_reason: 'PRIVACY.ERASED',
        }),
      ),
    ).toBe('handled');
    const view = await desk.viewProvenance(coordinator, piece);
    expect(view.links).toHaveLength(1);
    expect((await page.verify(view.verificationRef))?.maker).toEqual({ kind: 'none' });
  });
});

const registrationOf = (over: Partial<NewGiRegistration> = {}): NewGiRegistration => ({
  registration: newUuidV7(),
  registrationNumber: `SYNTH-${newUuidV7().slice(-8)}`,
  applicationNumber: 'SYNTH-APPLICATION',
  giName: 'Synthetic GI (test only)',
  giClass: 24,
  goodsDescription: 'Synthetic goods description',
  protectedScope: 'Synthetic protected scope',
  registeredProprietor: 'Synthetic proprietor',
  territory: 'Synthetic territory',
  journalNumber: 'SYNTH-1',
  craft,
  registeredOn: '2020-01-01',
  validUntil: '2099-12-31',
  ...over,
});

describe('Geographical Indication (1.42, DM-07 §07)', () => {
  it('gives a craft page its registrations word for word, and nothing for another craft (1.53)', async () => {
    const own = toDisplayId('craft', newId('craft'));
    const first = registrationOf({ craft: own, registeredOn: '2019-01-01' });
    const second = registrationOf({ craft: own });
    await desk.recordGiRegistration(coordinator, second);
    await desk.recordGiRegistration(coordinator, first);
    await desk.changeGiRegistration(coordinator, {
      registration: second.registration,
      status: 'lapsed',
      journalNumber: 'SYNTH-1',
      validUntil: '2099-12-31',
    });
    expect(await page.registrationsOfCraft(own)).toEqual([
      {
        giName: first.giName,
        registrationNumber: first.registrationNumber,
        protectedScope: first.protectedScope,
        registeredProprietor: first.registeredProprietor,
        territory: first.territory,
        status: 'registered',
        validUntil: first.validUntil,
      },
      expect.objectContaining({ registrationNumber: second.registrationNumber, status: 'lapsed' }),
    ]);
    expect(await page.registrationsOfCraft(toDisplayId('craft', newId('craft')))).toEqual([]);
    expect(await page.registrationsOfCraft('not-a-craft')).toEqual([]);
  });

  it('records the Registry’s facts once, under step-up, and lets a lapse and a renewal move', async () => {
    const input = registrationOf();
    asked = [];
    const saved = await desk.recordGiRegistration(coordinator, input);
    expect(asked).toEqual([expect.objectContaining({ permission: 'provenance.gi.registry.edit' })]);
    expect(saved).toMatchObject({ ...input, status: 'registered' });
    expect(await desk.recordGiRegistration(coordinator, input)).toEqual(saved);
    await expect(
      desk.recordGiRegistration(coordinator, { ...input, protectedScope: 'Another scope' }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.CONFLICT' });
    await expect(
      desk.recordGiRegistration(coordinator, { ...input, registration: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_NUMBER_TAKEN' });
    for (const wrong of [
      { ...input, giClass: 46 },
      { ...input, validUntil: input.registeredOn },
      { ...input, protectedScope: ' ' },
      { ...input, craft: 'craft_x' },
    ]) {
      await expect(desk.recordGiRegistration(coordinator, wrong)).rejects.toMatchObject({
        code: 'PROVENANCE.BAD_REGISTRATION',
      });
    }
    const lapsed = await desk.changeGiRegistration(coordinator, {
      registration: input.registration,
      status: 'lapsed',
      journalNumber: 'SYNTH-1',
      validUntil: '2099-12-31',
    });
    expect(lapsed.status).toBe('lapsed');
    const renewed = await desk.changeGiRegistration(coordinator, {
      registration: input.registration,
      status: 'registered',
      journalNumber: 'SYNTH-2',
      validUntil: '2109-12-31',
    });
    expect(renewed).toEqual({ ...saved, journalNumber: 'SYNTH-2', validUntil: '2109-12-31' });
    await desk.changeGiRegistration(coordinator, {
      registration: input.registration,
      status: 'removed',
      journalNumber: 'SYNTH-2',
      validUntil: '2109-12-31',
    });
    await expect(
      desk.changeGiRegistration(coordinator, {
        registration: input.registration,
        status: 'registered',
        journalNumber: 'SYNTH-2',
        validUntil: '2109-12-31',
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_REMOVED' });
    expect(
      (
        await sql(
          `SELECT envelope -> 'payload' ->> 'action' AS action FROM app.outbox
            WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'entity_id' = $1
            ORDER BY outbox_id`,
          [input.registration],
        )
      ).map(({ action }) => action),
    ).toEqual(['recorded', 'changed', 'changed', 'changed']);
  });

  it('needs a second person to verify, shows it on the page and the chain, and is withdrawn by a new row', async () => {
    const registration = await desk.recordGiRegistration(coordinator, registrationOf());
    const piece = await started();
    const codes = await desk.giCodes(coordinator);
    expect(codes).toEqual({
      bases: ['GI.SYNTHETIC_BASIS'],
      refusals: ['GI.SYNTHETIC_REFUSAL'],
      withdrawals: ['GI.SYNTHETIC_WITHDRAWAL'],
      synthetic: true,
    });
    const claimed = await desk.claimGi(coordinator, {
      claim: newUuidV7(),
      piece,
      registration: registration.registration,
      basis: 'GI.SYNTHETIC_BASIS',
    });
    expect(asked.at(-1)).toMatchObject({
      permission: 'provenance.gi.claim',
      scope: { cluster, craft: idOf(craft) },
    });
    expect(claimed).toMatchObject({ seq: 1, decision: 'claimed', claimedBy: coordinator.actor });
    expect((await desk.listGiClaimsAwaiting(verifier)).map(({ claim }) => claim)).toContain(
      claimed.claim,
    );
    await expect(
      desk.claimGi(coordinator, {
        claim: newUuidV7(),
        piece,
        registration: registration.registration,
        basis: 'GI.SYNTHETIC_BASIS',
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_CLAIMED' });
    // The claimant is never their own second pair of eyes.
    await expect(
      desk.decideGiClaim(coordinator, {
        decisionId: newUuidV7(),
        claim: claimed.claim,
        decision: 'verified',
        reasonCode: null,
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.SAME_PERSON' });
    const decision = {
      decisionId: newUuidV7(),
      claim: claimed.claim,
      decision: 'verified' as const,
      reasonCode: null,
    };
    const verified = await desk.decideGiClaim(verifier, decision);
    expect(asked.at(-1)).toMatchObject({
      permission: 'provenance.gi.verify',
      dualControl: 'own_row',
      scope: { cluster, craft: idOf(craft) },
    });
    const current = async () =>
      (await desk.listGiClaims(verifier)).filter((row) => row.piece === piece);
    expect(await current()).toEqual([verified]);
    expect(verified).toMatchObject({
      seq: 2,
      decision: 'verified',
      claimedBy: coordinator.actor,
      verifiedBy: verifier.actor,
    });
    expect(await desk.decideGiClaim(verifier, decision)).toEqual(verified);
    const view = await desk.viewProvenance(coordinator, piece);
    expect(view.links.at(-1)).toMatchObject({
      seq: 2,
      type: 'GiClaimRecorded',
      actor: verifier.actor,
    });
    expect(view.links[0]?.previousPrefix).toBeNull();
    expect(view.links[0]?.entryPrefix).toMatch(/^[0-9a-f]{10}$/);
    expect(view.links[1]?.previousPrefix).toBe(view.links[0]?.entryPrefix);
    expect(view.links[1]?.entryPrefix).not.toBe(view.links[0]?.entryPrefix);
    const before = await page.verify(view.verificationRef);
    expect(before?.gi).toEqual([
      { giName: 'Synthetic GI (test only)', protectedScope: 'Synthetic protected scope' },
    ]);
    expect((await desk.listGiClaimsAwaiting(verifier)).map(({ claim }) => claim)).not.toContain(
      claimed.claim,
    );
    const withdrawn = await desk.withdrawGiClaim(coordinator, {
      withdrawalId: newUuidV7(),
      claim: verified.claim,
      reasonCode: 'GI.SYNTHETIC_WITHDRAWAL',
    });
    expect(await current()).toEqual([withdrawn]);
    expect(withdrawn).toMatchObject({
      seq: 3,
      decision: 'withdrawn',
      supersedes: verified.claim,
      reasonCode: 'GI.SYNTHETIC_WITHDRAWAL',
    });
    expect((await page.verify(view.verificationRef))?.gi).toEqual([]);
    // One verified claim per piece and registration, ever.
    await expect(
      desk.claimGi(coordinator, {
        claim: newUuidV7(),
        piece,
        registration: registration.registration,
        basis: 'GI.SYNTHETIC_BASIS',
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_VERIFIED_ONCE' });
    expect(
      (await desk.viewProvenance(coordinator, piece)).giClaims.map(({ decision: d }) => d),
    ).toEqual(['claimed', 'verified', 'withdrawn']);
  });

  it('refuses with a reason, and refuses claims the maker is not entitled to', async () => {
    const live = await desk.recordGiRegistration(coordinator, registrationOf());
    const elsewhere = await desk.recordGiRegistration(
      coordinator,
      registrationOf({ craft: otherCraft }),
    );
    const expired = await desk.recordGiRegistration(
      coordinator,
      registrationOf({ validUntil: '2020-06-30' }),
    );
    const piece = await started();
    const claimOn = (registration: string, basis = 'GI.SYNTHETIC_BASIS', who = coordinator) =>
      desk.claimGi(who, { claim: newUuidV7(), piece, registration, basis });
    await expect(claimOn(elsewhere.registration)).rejects.toMatchObject({
      code: 'PROVENANCE.GI_OTHER_CRAFT',
    });
    await expect(claimOn(expired.registration)).rejects.toMatchObject({
      code: 'PROVENANCE.GI_NOT_IN_FORCE',
    });
    await expect(claimOn(newUuidV7())).rejects.toMatchObject({
      code: 'PROVENANCE.UNKNOWN_REGISTRATION',
    });
    // Free text is never a basis, and a code nobody wrote is refused.
    await expect(claimOn(live.registration, 'GI.PRODUCER_REGISTERED')).rejects.toMatchObject({
      code: 'PROVENANCE.GI_CODE_UNKNOWN',
    });
    const claimed = await claimOn(live.registration);
    await expect(
      desk.decideGiClaim(verifier, {
        decisionId: newUuidV7(),
        claim: claimed.claim,
        decision: 'refused',
        reasonCode: null,
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.BAD_DECISION' });
    const refused = await desk.decideGiClaim(verifier, {
      decisionId: newUuidV7(),
      claim: claimed.claim,
      decision: 'refused',
      reasonCode: 'GI.SYNTHETIC_REFUSAL',
    });
    expect(refused).toMatchObject({ decision: 'refused', reasonCode: 'GI.SYNTHETIC_REFUSAL' });
    await expect(
      desk.decideGiClaim(verifier, {
        decisionId: newUuidV7(),
        claim: claimed.claim,
        decision: 'verified',
        reasonCode: null,
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_DECIDED' });
    // A refusal leaves nothing on the chain, and a new claim may follow it.
    expect((await desk.viewProvenance(coordinator, piece)).links).toHaveLength(1);
    expect((await claimOn(live.registration)).seq).toBe(3);
  });

  it('checks both dates and current status again before verification, while allowing refusal', async () => {
    const piece = await started();
    const future = await desk.recordGiRegistration(
      coordinator,
      registrationOf({ registeredOn: '2098-01-01', validUntil: '2099-01-01' }),
    );
    const request = (registration: string) =>
      desk.claimGi(coordinator, {
        piece,
        registration,
        claim: newUuidV7(),
        basis: 'GI.SYNTHETIC_BASIS',
      });
    await expect(request(future.registration)).rejects.toMatchObject({
      code: 'PROVENANCE.GI_NOT_IN_FORCE',
    });
    const live = await desk.recordGiRegistration(coordinator, registrationOf());
    const submitted = await request(live.registration);
    expect((await desk.listGiClaims(verifier)).find((row) => row.piece === piece)).toEqual(
      submitted,
    );
    await desk.changeGiRegistration(coordinator, {
      registration: live.registration,
      status: 'lapsed',
      journalNumber: 'SYNTHETIC-LAPSE',
      validUntil: live.validUntil,
    });
    await expect(
      desk.decideGiClaim(verifier, {
        decisionId: newUuidV7(),
        claim: submitted.claim,
        decision: 'verified',
        reasonCode: null,
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_NOT_IN_FORCE' });
    const refused = await desk.decideGiClaim(verifier, {
      decisionId: newUuidV7(),
      claim: submitted.claim,
      decision: 'refused',
      reasonCode: 'GI.SYNTHETIC_REFUSAL',
    });
    expect((await desk.listGiClaims(verifier)).filter((row) => row.piece === piece)).toEqual([
      refused,
    ]);
    expect((await desk.viewProvenance(coordinator, piece)).links).toHaveLength(1);
  });

  it('gives a real account no synthetic code, so no real claim exists until the codes are written', async () => {
    expect(await desk.giCodes(real)).toEqual({
      bases: [],
      refusals: [],
      withdrawals: [],
      synthetic: false,
    });
    const registration = await desk.recordGiRegistration(real, registrationOf());
    const piece = await started({ synthetic: false });
    await expect(
      desk.claimGi(real, {
        claim: newUuidV7(),
        piece,
        registration: registration.registration,
        basis: 'GI.SYNTHETIC_BASIS',
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_CODE_UNKNOWN' });
    // And a test account never sees a real piece.
    await expect(desk.viewProvenance(coordinator, piece)).rejects.toMatchObject({
      code: 'PROVENANCE.UNKNOWN_PIECE',
    });
  });
});

describe('the scan-a-tag lookup (DM-07 §08)', () => {
  it('reads what a person types, refuses a mistyped character, and knows no reference it never issued', async () => {
    const piece = await started();
    const { verificationRef } = await desk.viewProvenance(coordinator, piece);
    const typed = `${verificationRef.slice(0, 4)}-${verificationRef.slice(4, 8)} ${verificationRef.slice(8)}`;
    const found = await page.verify(typed.toLowerCase());
    expect(found).toMatchObject({
      verificationRef,
      piece,
      craft,
      clusterId: cluster,
      maker: { kind: 'none' },
      gi: [],
      intakeAt: null,
      qualityCheck: null,
      dispatchedAt: null,
      making: [],
      history: [],
    });
    const wrong =
      verificationRef.slice(0, 5) +
      (verificationRef[5] === 'A' ? 'B' : 'A') +
      verificationRef.slice(6);
    expect(await page.verify(wrong)).toBeNull();
    expect(await page.verify('CQ31REXGRJ15')).toBeNull();
    expect(await page.verify('')).toBeNull();
    // A mistyped code is told apart from one no piece has (the buyer site's two messages).
    expect(page.wellFormed(typed.toLowerCase())).toBe(true);
    expect(page.wellFormed('CQ31REXGRJ15')).toBe(true);
    expect(page.wellFormed(wrong)).toBe(false);
    expect(page.wellFormed('')).toBe(false);
  });
});

describe('what a link holds, and what it refuses to hold', () => {
  it('keeps a delegate only when it is the maker, and a second PieceCreated starts nothing', async () => {
    const maker = toDisplayId('artisan', newId('artisan'));
    const delegated = (onBehalfOf: string) => {
      const { piece, event } = pieceCreated({ artisan: maker });
      const draft = PieceCreated.create({
        aggregateId: piece,
        context: { ...context(), onBehalfOf },
        payload: PieceCreated.read(event),
      });
      return { piece, event: delivered(draft) };
    };
    const genesis = consumerOf('provenance.chain_genesis');
    const forMaker = delegated(maker);
    const forStaff = delegated(verifier.actor);
    expect(await genesis.handle(forMaker.event)).toBe('handled');
    expect(await genesis.handle(forStaff.event)).toBe('handled');
    expect((await desk.viewProvenance(coordinator, forMaker.piece)).links[0]?.onBehalfOf).toBe(
      maker,
    );
    expect(
      (await desk.viewProvenance(coordinator, forStaff.piece)).links[0]?.onBehalfOf,
    ).toBeNull();
    // Told again in another envelope: the record began once and is left as it was.
    const again = delivered(
      PieceCreated.create({
        aggregateId: forMaker.piece,
        context: context(),
        payload: PieceCreated.read(forMaker.event),
      }),
    );
    const before = await desk.viewProvenance(coordinator, forMaker.piece);
    expect(await genesis.handle(again)).toBe('handled');
    expect(await desk.viewProvenance(coordinator, forMaker.piece)).toEqual(before);
  });

  it("marks the recorder's events as the piece is: a test account's, or a real one's", async () => {
    const synthetic = pieceCreated();
    const realPiece = pieceCreated({ synthetic: false });
    for (const { event } of [synthetic, realPiece]) {
      expect(await consumerOf('provenance.chain_genesis').handle(event)).toBe('handled');
    }
    // Every event about the chain, its audit records included.
    const flags = async (piece: string) => {
      const [row] = await sql('SELECT display_id FROM app.provenance_chain WHERE piece_id = $1', [
        idOf(piece),
      ]);
      return (
        await sql(
          `SELECT DISTINCT (envelope ->> 'is_synthetic')::boolean AS s FROM app.outbox
            WHERE aggregate_id = $1 OR envelope -> 'payload' ->> 'entity_id' = $1`,
          [String(row?.['display_id'])],
        )
      ).map(({ s }) => s);
    };
    expect(await flags(synthetic.piece)).toEqual([true]);
    expect(await flags(realPiece.piece)).toEqual([false]);
  });

  it('withholds only the withdrawing maker, and says why on the wire', async () => {
    const maker = toDisplayId('artisan', newId('artisan'));
    const theirs = await started({ artisan: maker });
    const someoneElses = await started();
    const project = consumerOf('provenance.maker_projection');
    await project.handle(
      profile(maker, {
        public_display_name: 'Synthetic Maker',
        public_village: null,
        public_story: null,
        consent_seq: 1,
        withheld_reason: null,
      }),
    );
    await project.handle(
      profile(maker, {
        public_display_name: null,
        public_village: null,
        public_story: null,
        consent_seq: 2,
        withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
      }),
    );
    expect((await desk.viewProvenance(coordinator, someoneElses)).links).toHaveLength(1);
    const { chain } = await desk.viewProvenance(coordinator, theirs);
    expect((await outboxOf(chain)).at(-1)).toMatchObject({
      event_type: 'ProvenanceRecorded',
      payload: {
        provenance_event_type: 'MakerIdentityWithheld',
        chain_seq: 2,
        reason_code: 'PRIVACY.CONSENT_WITHDRAWN',
      },
    });
  });

  it("withholds only a work-in-progress picture of a piece, with Media's own reason", async () => {
    const piece = await started();
    const making = workInProgress(piece);
    const primary = workInProgress(piece, 'piece_primary');
    const withdrawal = (asset: string, usage: 'work_in_progress' | 'piece_primary') =>
      delivered(
        AssetWithdrawn.create({
          aggregateId: asset,
          context: context(),
          payload: {
            usage,
            subject_kind: 'piece',
            subject_id: idOf(piece),
            reason_code: 'MEDIA.CONSENT_WITHDRAWN',
          },
        }),
      );
    const withholding = consumerOf('provenance.withheld_assets');
    expect(await withholding.handle(withdrawal(primary.aggregate_id, 'piece_primary'))).toBe(
      'handled',
    );
    expect(await withholding.handle(withdrawal(making.aggregate_id, 'work_in_progress'))).toBe(
      'handled',
    );
    expect(
      await sql(
        `SELECT asset_id, withheld_state, reason_code FROM app.withheld_asset
          WHERE asset_id = ANY($1::uuid[]) ORDER BY asset_id`,
        [[idOf(primary.aggregate_id), idOf(making.aggregate_id)]],
      ),
    ).toEqual([
      {
        asset_id: idOf(making.aggregate_id),
        withheld_state: 'withdrawn',
        reason_code: 'MEDIA.CONSENT_WITHDRAWN',
      },
    ]);
  });
});

describe('a race lost where DM-07 §06 says it is lost', () => {
  it("meets the partition's chain index by name and is run again from the new tip", async () => {
    // At READ COMMITTED a loser is told 23505 on provenance_event_pNN_chain rather than a
    // serialization failure, which `transaction` would retry by itself: the recompute is DM-07's.
    const piece = await started();
    const pool = createPool(conn());
    const header = await chainOf(pool, idOf(piece));
    if (header === undefined) throw new Error('no chain');
    const link = {
      eventType: 'DispatchedToBuyer' as const,
      reasonCode: null,
      actor: verifier.actor,
      onBehalfOf: null,
      assetRef: null,
      occurredAt: new Date(),
      device: null,
      sourceEventId: null,
      supersedesEventId: null,
      payload: {},
    };
    let attempts = 0;
    const lost: string[] = [];
    const held = Promise.withResolvers<undefined>();
    const racing = held.promise.then(() =>
      recomputeOnRace(async () => {
        attempts += 1;
        try {
          return await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
            appendLink(tx, header, link, context()),
          );
        } catch (error) {
          lost.push(String(constraintOf(error)));
          throw error;
        }
      }),
    );
    try {
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await appendLink(tx, header, link, context());
        held.resolve(undefined);
        for (let blocked = 0; blocked < 1;) {
          const [row] = await sql(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          );
          blocked = Number(row?.['n']);
        }
      });
      expect(await racing).toMatchObject({ seq: 3 });
    } finally {
      await pool.end();
    }
    expect(attempts).toBe(2);
    expect(lost).toEqual([expect.stringMatching(/^provenance_event_p[0-9]{2}_chain$/)]);
    expect((await desk.viewProvenance(coordinator, piece)).brokenAt).toBeNull();
  });
});

describe('GI claims an entitlement cannot reach', () => {
  it('refuses a lapsed registration, an unwritten withdrawal reason, and keeps real claims apart', async () => {
    const live = await desk.recordGiRegistration(coordinator, registrationOf());
    const lapsed = await desk.recordGiRegistration(coordinator, registrationOf());
    await desk.changeGiRegistration(coordinator, {
      registration: lapsed.registration,
      status: 'lapsed',
      journalNumber: lapsed.journalNumber,
      validUntil: lapsed.validUntil,
    });
    const piece = await started();
    await expect(
      desk.claimGi(coordinator, {
        claim: newUuidV7(),
        piece,
        registration: lapsed.registration,
        basis: 'GI.SYNTHETIC_BASIS',
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_NOT_IN_FORCE' });
    const claimed = await desk.claimGi(coordinator, {
      claim: newUuidV7(),
      piece,
      registration: live.registration,
      basis: 'GI.SYNTHETIC_BASIS',
    });
    const verified = await desk.decideGiClaim(verifier, {
      decisionId: newUuidV7(),
      claim: claimed.claim,
      decision: 'verified',
      reasonCode: null,
    });
    await expect(
      desk.withdrawGiClaim(coordinator, {
        withdrawalId: newUuidV7(),
        claim: verified.claim,
        reasonCode: 'GI.ENTITLEMENT_LAPSED',
      }),
    ).rejects.toMatchObject({ code: 'PROVENANCE.GI_CODE_UNKNOWN' });
    // A real claim (written here by hand: no real code exists to make one) waits only for real
    // accounts; a test account's queue never shows it, and a real account's never shows theirs.
    const realPiece = await started({ synthetic: false });
    const realClaim = newUuidV7();
    await sql(
      `INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq, gi_registration_id,
         decision, basis, claimed_by, occurred_at)
       VALUES ($1, $2, 1, $3, 'claimed', 'GI.SYNTHETIC_BASIS', $4, now())`,
      [realClaim, idOf(realPiece), live.registration, real.actor],
    );
    const waiting = async (who: Caller) =>
      (await desk.listGiClaimsAwaiting(who)).map(({ claim }) => claim);
    expect(await waiting(verifier)).not.toContain(realClaim);
    expect(await waiting(real)).toEqual([realClaim]);
    expect((await desk.listGiClaims(verifier)).map((row) => row.claim)).not.toContain(realClaim);
    expect((await desk.listGiClaims(real)).map((row) => row.claim)).toEqual([realClaim]);
  });
});

describe('readiness reported in the village (1.39, DM-07 §10)', () => {
  const readiness = (
    piece: string,
    over: { ready?: boolean; device?: Date | null; offset?: number | null } = {},
  ) => {
    const device = over.device === undefined ? new Date(Date.now() - 3_600_000) : over.device;
    const offset = over.offset === undefined ? 120_000 : over.offset;
    return delivered(
      PieceReadyReported.create({
        aggregateId: piece,
        context: { ...context(), onBehalfOf: toDisplayId('artisan', newId('artisan')) },
        occurredAt: device === null ? new Date() : new Date(device.getTime() - (offset ?? 0)),
        ...(device === null ? {} : { clientOccurredAt: device }),
        payload: {
          piece_ref: piece,
          artisan_ref: toDisplayId('artisan', newId('artisan')),
          cluster_ref: cluster,
          report_seq: 1,
          ready: over.ready ?? true,
          reason_code: over.ready === false ? 'READY.SYNTHETIC_REASON' : null,
          clock_offset_ms: device === null ? null : offset,
        },
      }),
    );
  };

  it("writes a phone's report as a reported link, its time and offset carried unchanged", async () => {
    const piece = await started();
    const report = readiness(piece);
    const consumer = consumerOf('provenance.readiness');
    expect(await consumer.handle(report)).toBe('handled');
    expect(await consumer.handle(report)).toBe('duplicate');
    const view = await desk.viewProvenance(coordinator, piece);
    expect(view.links.at(-1)).toMatchObject({
      seq: 2,
      type: 'ReadinessReported',
      confidence: 'reported',
      occurredAt: new Date(report.occurred_at),
      onBehalfOf: report.on_behalf_of,
    });
    expect(
      await sql(
        `SELECT client_occurred_at AS device, clock_offset_ms::int AS offset
           FROM app.provenance_event WHERE piece_id = $1 AND chain_seq = 2`,
        [idOf(piece)],
      ),
    ).toEqual([{ device: new Date(report.client_occurred_at ?? ''), offset: 120_000 }]);
    expect(view.brokenAt).toBeNull();
  });

  it('writes no link for a report no device timed, nor for a piece not ready', async () => {
    const piece = await started();
    const consumer = consumerOf('provenance.readiness');
    expect(await consumer.handle(readiness(piece, { device: null }))).toBe('handled');
    expect(await consumer.handle(readiness(piece, { ready: false }))).toBe('handled');
    expect((await desk.viewProvenance(coordinator, piece)).links).toHaveLength(1);
    await expect(
      consumer.handle(readiness(toDisplayId('piece', newId('piece')))),
    ).rejects.toMatchObject({ code: 'PROVENANCE.NO_CHAIN' });
  });
});

describe('a batch left its cluster (2.02, DM-07 §10)', () => {
  const departed = (pieces: readonly string[]) => {
    const batch = toDisplayId('batch', newId('batch'));
    // The phone runs five minutes fast; the batch left two hours ago.
    const left = new Date(Date.now() - 2 * 3_600_000);
    return delivered(
      BatchDispatched.create({
        aggregateId: batch,
        context: context(),
        occurredAt: left,
        clientOccurredAt: new Date(left.getTime() + 300_000),
        payload: {
          batch_ref: batch,
          cluster_ref: cluster,
          transport_mode: 'shared_tempo',
          dispatched_at: rfc3339(left),
          clock_offset_ms: 300_000,
          lines: pieces.map((piece_ref) => ({
            line_ref: newUuidV7(),
            piece_ref,
            line_kind: 'new_stock' as const,
          })),
        },
      }),
    );
  };

  it('writes one link on every piece it carries, with the phone’s own time', async () => {
    const pieces = [await started(), await started()];
    const event = departed(pieces);
    const consumer = consumerOf('provenance.batch_departed');
    expect(await consumer.handle(event)).toBe('handled');
    expect(await consumer.handle(event)).toBe('duplicate');
    for (const piece of pieces) {
      const view = await desk.viewProvenance(coordinator, piece);
      expect(view.brokenAt).toBeNull();
      expect(view.links).toHaveLength(2);
      expect(view.links[1]).toMatchObject({
        type: 'BatchDeparted',
        actor: coordinator.actor,
        confidence: 'reported',
        occurredAt: new Date(event.occurred_at),
      });
      const [row] = await sql(
        `SELECT client_occurred_at AS at, clock_offset_ms::text AS offset, payload
           FROM app.provenance_event WHERE piece_id = $1 AND chain_seq = 2`,
        [idOf(piece)],
      );
      expect(row).toEqual({
        at: new Date(event.client_occurred_at ?? ''),
        offset: '300000',
        payload: { batch_ref: event.aggregate_id, transport_mode: 'shared_tempo' },
      });
    }
  });

  it('is written whole or not at all: a chain not begun holds the batch, which is tried again', async () => {
    const known = await started();
    const { piece, event: created } = pieceCreated();
    const event = departed([known, piece]);
    const consumer = consumerOf('provenance.batch_departed');
    await expect(consumer.handle(event)).rejects.toMatchObject({ code: 'PROVENANCE.NO_CHAIN' });
    expect((await desk.viewProvenance(coordinator, known)).links).toHaveLength(1);
    await consumerOf('provenance.chain_genesis').handle(created);
    expect(await consumer.handle(event)).toBe('handled');
    expect((await desk.viewProvenance(coordinator, known)).links).toHaveLength(2);
    expect((await desk.viewProvenance(coordinator, piece)).links).toHaveLength(2);
  });
});

describe('what the hub did with it (2.10, 2.11, 2.14; DM-07 §03, §10)', () => {
  it('has a link for its intake, for every inspection and for its leaving, in order', async () => {
    const piece = await started();
    const left = new Date(Date.now() - 3_600_000);
    const seen = (attempt_no: number) => ({
      piece_ref: piece,
      qc_ref: toDisplayId('qc', newId('qc')),
      attempt_no,
      craft_ref: craft,
      checklist_version: 'qc.checklist.sample@1',
      items_checked: 3,
      inspector: verifier.actor,
      inspected_at: rfc3339(left),
    });
    const said = { aggregateId: piece, context: context(), occurredAt: left };
    const [first, second] = [seen(1), seen(2)];
    const events = [
      ItemReceived.create({
        ...said,
        clientOccurredAt: new Date(left.getTime() - 120_000),
        payload: {
          piece_ref: piece,
          hub_ref: newUuidV7(),
          hub_code: 'SAMPLE_HUB',
          bin_code: 'IN-01-01',
          arrival_kind: 'direct_drop',
          condition: 'sound',
          batch_ref: null,
          line_ref: null,
          received_at: rfc3339(left),
          clock_offset_ms: -120_000,
        },
      }),
      QCFailed.create({
        ...said,
        payload: {
          ...first,
          reason_code: 'QC.SAMPLE_SCUFF',
          verdict: 'failed_minor',
          findings: [{ code: 'QC.SAMPLE_SCUFF', severity: 'minor', item: 'rim' }],
          photo_ref: null,
        },
      }),
      QCPassed.create({ ...said, payload: { ...second, reason_code: 'QC.PASSED' } }),
      ItemDispatched.create({
        ...said,
        payload: {
          piece_ref: piece,
          hub_ref: newUuidV7(),
          courier_code: 'SAMPLE_A',
          awb: 'SAMPLE-000001',
          dispatched_at: rfc3339(left),
        },
      }),
    ].map(delivered);
    const consumer = consumerOf('provenance.hub_record');
    for (const event of events) expect(await consumer.handle(event)).toBe('handled');
    for (const event of events) expect(await consumer.handle(event)).toBe('duplicate');
    const view = await desk.viewProvenance(coordinator, piece);
    expect(view.brokenAt).toBeNull();
    expect(
      view.links.map(({ type, reasonCode, confidence }) => [type, reasonCode, confidence]),
    ).toEqual([
      ['PieceRegistered', null, 'confirmed'],
      ['IntakeCaptured', null, 'reported'],
      ['QualityCheckRecorded', 'QC.SAMPLE_SCUFF', 'confirmed'],
      ['QualityCheckRecorded', 'QC.PASSED', 'confirmed'],
      ['DispatchedToBuyer', null, 'confirmed'],
    ]);
    const rows = await sql(
      `SELECT clock_offset_ms::text AS offset, payload FROM app.provenance_event
        WHERE piece_id = $1 AND chain_seq BETWEEN 2 AND 4 ORDER BY chain_seq`,
      [idOf(piece)],
    );
    expect(rows).toEqual([
      { offset: '-120000', payload: { hub_code: 'SAMPLE_HUB', condition: 'sound' } },
      { offset: null, payload: { qc_ref: first.qc_ref, attempt_no: 1 } },
      { offset: null, payload: { qc_ref: second.qc_ref, attempt_no: 2 } },
    ]);
  });
});

it('withholds a making video without rewriting the original chain (DM-15 1.2)', async () => {
  const piece = await started();
  const id = newId('asset');
  const aggregateId = toDisplayId('asset', id);
  const subject = {
    media_kind: 'video',
    usage: 'work_in_progress',
    subject_kind: 'piece',
    subject_id: idOf(piece),
  } as const;
  const approval = delivered(
    AssetApproved.create({
      aggregateId,
      context: context(),
      payload: { ...subject, cdn_prefix: `pub/${id}/`, profiles: ['720p', '480p', 'poster'] },
    }),
  );
  expect(await consumerOf('provenance.making_recorded').handle(approval)).toBe('handled');
  const before = await desk.viewProvenance(coordinator, piece);
  expect((await page.verify(before.verificationRef))?.making).toEqual([
    { seq: 2, asset: aggregateId, shown: true },
  ]);
  const removal = delivered(
    AssetWithdrawn.create({
      aggregateId,
      context: context(),
      payload: { ...subject, reason_code: 'MEDIA.CONSENT_WITHDRAWN' },
    }),
  );
  expect(await consumerOf('provenance.withheld_assets').handle(removal)).toBe('handled');
  expect((await page.verify(before.verificationRef))?.making).toEqual([
    { seq: 2, asset: aggregateId, shown: false },
  ]);
  expect(await desk.viewProvenance(coordinator, piece)).toEqual(before);
});
