import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ARTISAN_DESK,
  MEDIA_DESK,
  ContractRegistry,
  PIECE_DESK,
  PIECE_PAGE,
  MAKER_RATE,
  PIECE_TERMS,
  PIECE_TRAVEL,
  STAFF,
  type ArtisanContract,
  type MediaContract,
  type ArtisanView,
  type NewPiece,
  type PieceContract,
  type PiecePageContract,
  type PieceTermsContract,
  type PieceTravelContract,
  type RunningModule,
  type StaffContract,
  verifyPath,
} from '@kalakar/contracts';
import {
  ArtisanStatusChanged,
  AssetApproved,
  AssetWithdrawn,
  BatchDispatched,
  ItemDispatched,
  ItemReceived,
  ListingPublished,
  ListingUnpublished,
  PiecesReserved,
  QCFailed,
  QCPassed,
  ReservationConfirmed,
  ReservationExpired,
  ReservationReleased,
  VerificationReferenceMinted,
  rfc3339,
  type Envelope,
} from '@kalakar/events';
import { newId, newUuidV7, parseDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import {
  NotPermitted,
  needsElevation,
  type AccessRequest,
  type Caller,
  type Decision,
  type Elevation,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { PIECE } from '../../src/index.js';

// Pieces (task 1.36, DM-06): created in draft, two axes apart, hub-held only under a hold.rules
// version two founders put in force (decisions 0041, 0056). The people and objects are invented.
const DATABASE = 'kalakar_piece';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const founder = person();
const otherFounder = person();
/** Not a test account. */
const real = person();
let denied: Permission | undefined;
let lastAsked: AccessRequest | undefined;
/** Each maker's rate for the craft, as SVC-02 would tell it, and the days it was asked about. */
const rates = new Map<string, { rateVersion: string; rateMinor: bigint }>();
const rateDays: string[] = [];
const approvals = new Map<
  string,
  { subjectRef: string; requestedBy: string; approvedBy: string | null }
>();

const cluster = newUuidV7();
const craft = toDisplayId('craft', newId('craft'));
const retiredCraft = toDisplayId('craft', newId('craft'));
const artisan = toDisplayId('artisan', newId('artisan'));
const paused = toDisplayId('artisan', newId('artisan'));
const makers = new Map<string, ArtisanView>(
  [artisan, paused].map((ref) => [
    ref,
    {
      artisan: ref,
      status: ref === paused ? 'paused' : 'active',
      statusReasonCode: ref === paused ? 'ARTISAN.SYNTHETIC' : null,
      primaryCraft: craft,
      verifiedAt: new Date(),
      clusterId: cluster,
      publicProfile: { displayName: null, village: null, story: null },
    },
  ]),
);

/** The pictures Media holds in this test: what each is of, and its state. */
const pictures = new Map<string, { usage: string; subjectId: string; state: string }>();
function picture(of: string, usage = 'condition_note', state = 'approved'): string {
  const ref = toDisplayId('asset', newId('asset'));
  pictures.set(ref, { usage, subjectId: parseDisplayId(of).id, state });
  return ref;
}

let database: TestPostgres | undefined;
let running: RunningModule | undefined;
let desk: PieceContract;
let shop: PiecePageContract;
let travel: PieceTravelContract;
let termsOf: PieceTermsContract;

beforeAll(async () => {
  database = await startPostgres(['DM-06']);
  const connection = database.connection(DATABASE, `${DATABASE}_app`);
  const contracts = new ContractRegistry();
  contracts.bind(ACCESS, {
    evaluate: (request) => {
      lastAsked = request;
      const { caller, permission, dualControl } = request;
      if (
        ![founder.actor, otherFounder.actor, real.actor].includes(caller.actor) ||
        permission === denied
      ) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      let elevation: Elevation = needsElevation(request)
        ? { kind: 'step_up', elevationId: caller.sessionId }
        : { kind: 'none' };
      if (permission === 'engine.rule_version.approve') {
        if (dualControl === undefined || dualControl === 'own_row') {
          return Promise.resolve<Decision>({ kind: 'approval_required', permission });
        }
        const approval = approvals.get(dualControl.requestId);
        if (
          approval?.requestedBy !== caller.actor ||
          approval.subjectRef !== dualControl.subjectRef ||
          approval.approvedBy === null
        ) {
          return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
        }
        approvals.delete(dualControl.requestId);
        elevation = {
          kind: 'dual_control',
          elevationId: dualControl.requestId,
          approvedBy: approval.approvedBy,
        };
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
          elevation,
        },
      });
    },
  });
  const staff: Pick<StaffContract, 'requestApproval'> = {
    requestApproval: ({ actor }, { subjectRef }) => {
      const requestId = newUuidV7();
      approvals.set(requestId, { subjectRef, requestedBy: actor, approvedBy: null });
      return Promise.resolve({ requestId, expiresAt: new Date() });
    },
  };
  contracts.bind(STAFF, staff as StaffContract);
  const artisans: Pick<ArtisanContract, 'viewArtisan' | 'listCrafts'> = {
    viewArtisan: (_caller, ref) => {
      const found = makers.get(ref);
      return found === undefined
        ? Promise.reject(Object.assign(new Error('ARTISAN.UNKNOWN'), { code: 'ARTISAN.UNKNOWN' }))
        : Promise.resolve(found);
    },
    listCrafts: () =>
      Promise.resolve([
        { craft, isPrimary: true, yearsInCraft: null, retiredAt: null },
        { craft: retiredCraft, isPrimary: false, yearsInCraft: null, retiredAt: new Date() },
      ]),
  };
  contracts.bind(ARTISAN_DESK, artisans as ArtisanContract);
  // Media as a condition note's photograph needs it: what the picture is of, and its state.
  const media: Pick<MediaContract, 'viewAsset'> = {
    viewAsset: (_caller, ref) => {
      const found = pictures.get(ref);
      return found === undefined
        ? Promise.reject(Object.assign(new Error('MEDIA.UNKNOWN'), { code: 'MEDIA.UNKNOWN' }))
        : Promise.resolve(found as Awaited<ReturnType<MediaContract['viewAsset']>>);
    },
  };
  contracts.bind(MEDIA_DESK, media as MediaContract);
  contracts.bind(MAKER_RATE, {
    rateOn: (maker, ofCraft, day) => {
      rateDays.push(day);
      return Promise.resolve(rates.get(`${maker} ${ofCraft}`) ?? null);
    },
  });
  running = await PIECE.start({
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
  desk = contracts.resolve(PIECE_DESK);
  shop = contracts.resolve(PIECE_PAGE);
  travel = contracts.resolve(PIECE_TRAVEL);
  termsOf = contracts.resolve(PIECE_TERMS);
}, 120_000);

afterAll(async () => {
  await running?.stop?.();
  await database?.stop();
});

const newPiece = (over: Partial<NewPiece> = {}): NewPiece => ({
  pieceId: newUuidV7(),
  artisan,
  craft,
  stockPosture: 'village_held',
  holdRules: [],
  dimensionsMm: { length: 300, width: 200, height: 150 },
  weightG: 1200,
  ...over,
});

const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];

describe('a piece', () => {
  it('is created in draft, with its maker, its two axes apart, and told of once', async () => {
    const input = newPiece();
    const piece = await desk.createPiece(founder, input);
    expect(lastAsked).toMatchObject({
      permission: 'piece.create',
      scope: { cluster },
    });
    expect(piece).toMatchObject({
      piece: toDisplayId('piece', input.pieceId as never),
      artisan,
      craft,
      clusterId: cluster,
      state: 'draft',
      location: 'with_artisan',
      stockPosture: 'village_held',
      holdRule: null,
      holdRulesVersion: null,
      dimensionsMm: { length: 300, width: 200, height: 150 },
      weightG: 1200,
      verificationRef: null,
    });
    // Sent again: the same piece, and nothing told twice.
    expect(await desk.createPiece(founder, input)).toEqual(piece);
    const events = await sql(
      `SELECT event_type, envelope -> 'payload' AS payload FROM app.outbox
        WHERE aggregate_id = $1 ORDER BY outbox_id`,
      [piece.piece],
    );
    expect(events).toEqual([
      {
        event_type: 'PieceCreated',
        payload: {
          piece_ref: piece.piece,
          artisan_ref: artisan,
          craft_ref: craft,
          cluster_ref: cluster,
          stock_posture: 'village_held',
          location: 'with_artisan',
          hold_rule: null,
          hold_rule_version: null,
        },
      },
    ]);
    const audits = await sql(
      `SELECT envelope -> 'payload' ->> 'action' AS action FROM app.outbox
        WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'entity_id' = $1`,
      [piece.piece],
    );
    expect(audits).toEqual([{ action: 'created' }]);
    // The same ID with other details is refused, not merged.
    await expect(desk.createPiece(founder, { ...input, weightG: 1300 })).rejects.toMatchObject({
      code: 'PIECE.CONFLICT',
    });
    expect(await desk.viewPiece(founder, piece.piece)).toEqual(piece);
    expect((await desk.listPieces(founder, artisan)).map(({ piece: ref }) => ref)).toContain(
      piece.piece,
    );
  });

  it('is only for an active maker, in a craft they practise, under piece.create', async () => {
    await expect(desk.createPiece(founder, newPiece({ artisan: paused }))).rejects.toMatchObject({
      code: 'PIECE.ARTISAN_NOT_ACTIVE',
    });
    await expect(
      desk.createPiece(founder, newPiece({ craft: retiredCraft })),
    ).rejects.toMatchObject({ code: 'PIECE.CRAFT_NOT_PRACTISED' });
    await expect(
      desk.createPiece(founder, newPiece({ craft: toDisplayId('craft', newId('craft')) })),
    ).rejects.toMatchObject({ code: 'PIECE.CRAFT_NOT_PRACTISED' });
    denied = 'piece.create';
    await expect(desk.createPiece(founder, newPiece())).rejects.toBeInstanceOf(NotPermitted);
    denied = undefined;
    for (const wrong of [
      newPiece({ pieceId: 'not-an-id' }),
      newPiece({ dimensionsMm: { length: 0, width: 1, height: 1 } }),
      newPiece({ weightG: 0 }),
      newPiece({ weightG: 1.5 }),
    ]) {
      await expect(desk.createPiece(founder, wrong)).rejects.toMatchObject({
        code: 'PIECE.BAD_PIECE',
      });
    }
    await expect(
      desk.createPiece(founder, newPiece({ holdRules: ['fragile'] })),
    ).rejects.toMatchObject({ code: 'PIECE.HOLD_RULE_WITHOUT_HOLD' });
  });

  it('is seen only by the same kind of account, under piece.view in its cluster', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    await expect(desk.viewPiece(real, piece.piece)).rejects.toMatchObject({
      code: 'PIECE.UNKNOWN',
    });
    expect((await desk.listPieces(real, artisan)).map(({ piece: ref }) => ref)).not.toContain(
      piece.piece,
    );
    await desk.viewPiece(founder, piece.piece);
    expect(lastAsked).toMatchObject({ permission: 'piece.view', scope: { cluster } });
    denied = 'piece.view';
    await expect(desk.viewPiece(founder, piece.piece)).rejects.toBeInstanceOf(NotPermitted);
    await expect(desk.listPieces(founder, artisan)).rejects.toBeInstanceOf(NotPermitted);
    denied = undefined;
    await expect(desk.viewPiece(founder, 'piece_x')).rejects.toMatchObject({
      code: 'PIECE.UNKNOWN',
    });
  });
});

describe('hold.rules (decisions 0041, 0056)', () => {
  it('holds nothing at the hub until two founders have put v1 in force', async () => {
    expect(await desk.holdRules(founder)).toEqual({
      inForce: null,
      proposable: { version: 1, bodyHash: expect.stringMatching(/^[0-9a-f]{64}$/) },
    });
    await expect(
      desk.createPiece(founder, newPiece({ stockPosture: 'hub_held', holdRules: ['fragile'] })),
    ).rejects.toMatchObject({ code: 'PIECE.HOLD_RULES_NOT_IN_FORCE' });

    const { requestId } = await desk.requestHoldRules(founder, 'Synthetic reason for v1');
    // Not yet approved, or by the same person, or asked for by another: refused, nothing written.
    await expect(desk.activateHoldRules(founder, requestId)).rejects.toBeInstanceOf(NotPermitted);
    const approval = approvals.get(requestId);
    if (approval === undefined) throw new Error('Expected the request');
    approval.approvedBy = founder.actor;
    await expect(desk.activateHoldRules(founder, requestId)).rejects.toMatchObject({
      code: 'PIECE.HOLD_RULES_APPROVAL_REQUIRED',
    });
    const second = await desk.requestHoldRules(founder, 'Synthetic reason for v1');
    const approved = approvals.get(second.requestId);
    if (approved === undefined) throw new Error('Expected the request');
    approved.approvedBy = otherFounder.actor;
    await expect(desk.activateHoldRules(otherFounder, second.requestId)).rejects.toBeInstanceOf(
      NotPermitted,
    );
    expect(await sql(`SELECT 1 FROM app.rule_version`)).toEqual([]);

    const third = await desk.requestHoldRules(founder, 'Synthetic reason for v1');
    const ok = approvals.get(third.requestId);
    if (ok === undefined) throw new Error('Expected the request');
    ok.approvedBy = otherFounder.actor;
    const view = await desk.activateHoldRules(founder, third.requestId);
    expect(view).toEqual({ inForce: { version: 1, since: expect.any(Date) }, proposable: null });
    expect(
      await sql(
        `SELECT rule_set, version_no, status, created_by, approved_by, body FROM app.rule_version`,
      ),
    ).toEqual([
      {
        rule_set: 'hold.rules',
        version_no: 1,
        status: 'active',
        created_by: founder.actor,
        approved_by: otherFounder.actor,
        body: {
          precedence: ['corporate_stock', 'high_value', 'fragile', 'proven_seller'],
          decided_by: 'person',
          figures: null,
          source: 'DM-06 §09; decision 0041',
        },
      },
    ]);
    await expect(desk.requestHoldRules(founder, 'Synthetic reason again')).rejects.toMatchObject({
      code: 'PIECE.HOLD_RULES_EXIST',
    });
    // The application's own login still may not write a rule version (DM-06's grants).
    if (database === undefined) throw new Error('Expected the database');
    const app = database.connection(DATABASE, `${DATABASE}_app`);
    const { createPool } = await import('@kalakar/db');
    const pool = createPool(app);
    try {
      await expect(
        pool.query(`UPDATE app.rule_version SET status = 'superseded'`),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await pool.end();
    }
  });

  it('records the first ticked rule by precedence, and pins the version', async () => {
    const piece = await desk.createPiece(
      founder,
      newPiece({ stockPosture: 'hub_held', holdRules: ['proven_seller', 'fragile', 'high_value'] }),
    );
    expect(piece).toMatchObject({
      stockPosture: 'hub_held',
      holdRule: 'high_value',
      holdRulesVersion: 1,
      location: 'with_artisan',
      state: 'draft',
    });
    const [event] = await sql(
      `SELECT envelope -> 'payload' AS payload FROM app.outbox
        WHERE aggregate_id = $1 AND event_type = 'PieceCreated'`,
      [piece.piece],
    );
    expect(event?.['payload']).toMatchObject({
      hold_rule: 'high_value',
      hold_rule_version: 'hold.rules@1',
    });
    await expect(
      desk.createPiece(founder, newPiece({ stockPosture: 'hub_held', holdRules: [] })),
    ).rejects.toMatchObject({ code: 'PIECE.HOLD_RULE_REQUIRED' });
  });
});

/** Provenance minted a reference for this piece: the event as Piece receives it. */
function minted(piece: string, reference: string, synthetic = true) {
  return {
    ...VerificationReferenceMinted.create({
      aggregateId: toDisplayId('prov', newId('prov')),
      context: {
        actor: 'system:provenance.recorder',
        correlationId: founder.correlationId,
        isSynthetic: synthetic,
      },
      payload: {
        piece_ref: piece,
        chain_ref: toDisplayId('prov', newId('prov')),
        verification_ref: reference,
        minted_at: rfc3339(new Date()),
      },
    }),
    recorded_at: rfc3339(new Date()),
  };
}

const keeper = () => {
  const found = running?.consumers?.find(({ group }) => group === 'piece.verification_ref');
  if (found === undefined) throw new Error('Expected the reference consumer');
  return found;
};

describe('the verification reference and the tag (1.37, DM-06 §07)', () => {
  it('keeps the reference Provenance minted, once, and refuses another', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const event = minted(piece.piece, 'CQ31REXGRJ15');
    expect(await keeper().handle(event)).toBe('handled');
    expect(await keeper().handle(event)).toBe('duplicate');
    expect((await desk.viewPiece(founder, piece.piece)).verificationRef).toBe('CQ31REXGRJ15');
    // The same reference again, from another delivery, changes nothing.
    expect(await keeper().handle(minted(piece.piece, 'CQ31REXGRJ15'))).toBe('handled');
    await expect(keeper().handle(minted(piece.piece, '000000000000'))).rejects.toMatchObject({
      code: 'PIECE.REFERENCE_DIFFERS',
    });
    await expect(
      keeper().handle(minted(toDisplayId('piece', newId('piece')), '000000000000')),
    ).rejects.toMatchObject({ code: 'PIECE.UNKNOWN' });
    expect((await desk.viewPiece(founder, piece.piece)).verificationRef).toBe('CQ31REXGRJ15');
    expect(
      await sql(
        `SELECT envelope ->> 'actor' AS actor, envelope -> 'payload' ->> 'permission_used' AS p,
                envelope -> 'payload' ->> 'action' AS action
           FROM app.outbox WHERE event_type = 'AuditRecorded'
            AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id`,
        [piece.piece],
      ),
    ).toEqual([
      { actor: founder.actor, p: 'piece.create', action: 'created' },
      { actor: 'system:piece.recorder', p: 'piece.record', action: 'reference_set' },
    ]);
  });

  it('prints a tag only once the reference exists, one live at a time, and a reprint keeps it', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const first = newUuidV7();
    await expect(
      desk.printTag(founder, { piece: piece.piece, tagId: first }),
    ).rejects.toMatchObject({ code: 'PIECE.NO_REFERENCE_YET' });
    expect(await keeper().handle(minted(piece.piece, '000000000000'))).toBe('handled');
    const printed = await desk.printTag(founder, { piece: piece.piece, tagId: first });
    expect(lastAsked).toMatchObject({
      permission: 'piece.edit',
      scope: { cluster, craft: parseDisplayId(craft).id },
    });
    expect(printed).toMatchObject({
      verificationRef: '000000000000',
      tag: { tagId: first, seq: 1, printedBy: founder.actor },
    });
    expect(verifyPath('000000000000')).toBe('/verify/000000000000');
    // Sent again: the same tag. Another while it is live: refused, a reprint retires it.
    expect(await desk.printTag(founder, { piece: piece.piece, tagId: first })).toEqual(printed);
    await expect(
      desk.printTag(founder, { piece: piece.piece, tagId: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'PIECE.TAG_LIVE' });
    // A reprint needs a live tag to retire.
    const untagged = await desk.createPiece(founder, newPiece());
    await keeper().handle(minted(untagged.piece, toReference(untagged.piece)));
    await expect(
      desk.reprintTag(founder, {
        piece: untagged.piece,
        tagId: newUuidV7(),
        ending: 'replaced',
        reasonCode: 'TAG.SYNTHETIC_REASON',
      }),
    ).rejects.toMatchObject({ code: 'PIECE.NO_TAG' });
    expect((await desk.viewPiece(founder, untagged.piece)).tag).toBeNull();
    const codes = await desk.tagCodes(founder);
    expect(codes).toEqual({
      reasons: ['TAG.REPLACED', 'TAG.DAMAGED', 'TAG.DESTROYED', 'TAG.SYNTHETIC_REASON'],
      synthetic: true,
    });
    await expect(
      desk.reprintTag(founder, {
        piece: piece.piece,
        tagId: newUuidV7(),
        ending: 'damaged',
        reasonCode: 'TAG.WATER_DAMAGE',
      }),
    ).rejects.toMatchObject({ code: 'PIECE.TAG_CODE_UNKNOWN' });
    const second = newUuidV7();
    const reprinted = await desk.reprintTag(founder, {
      piece: piece.piece,
      tagId: second,
      ending: 'damaged',
      reasonCode: 'TAG.SYNTHETIC_REASON',
    });
    expect(reprinted).toMatchObject({
      verificationRef: '000000000000',
      tag: { tagId: second, seq: 2 },
    });
    expect(
      await desk.reprintTag(founder, {
        piece: piece.piece,
        tagId: second,
        ending: 'damaged',
        reasonCode: 'TAG.SYNTHETIC_REASON',
      }),
    ).toEqual(reprinted);
    expect(
      await sql(
        `SELECT tag_seq, status, retired_reason_code, retired_at IS NOT NULL AS retired
           FROM app.piece_tag WHERE piece_id = $1 ORDER BY tag_seq`,
        [parseDisplayId(piece.piece).id],
      ),
    ).toEqual([
      { tag_seq: 1, status: 'damaged', retired_reason_code: 'TAG.SYNTHETIC_REASON', retired: true },
      { tag_seq: 2, status: 'active', retired_reason_code: null, retired: false },
    ]);
    // A tag ID already used on another piece is not this piece's tag.
    const other = await desk.createPiece(founder, newPiece());
    await keeper().handle(minted(other.piece, toReference(other.piece)));
    await expect(
      desk.printTag(founder, { piece: other.piece, tagId: first }),
    ).rejects.toMatchObject({ code: 'PIECE.CONFLICT' });
  });

  it('gives a real account no synthetic code, and tags only under piece.edit', async () => {
    expect(await desk.tagCodes(real)).toEqual({
      reasons: ['TAG.REPLACED', 'TAG.DAMAGED', 'TAG.DESTROYED'],
      synthetic: false,
    });
    const piece = await desk.createPiece(real, newPiece());
    expect(await keeper().handle(minted(piece.piece, toReference(piece.piece), false))).toBe(
      'handled',
    );
    await desk.printTag(real, { piece: piece.piece, tagId: newUuidV7() });
    await expect(
      desk.reprintTag(real, {
        piece: piece.piece,
        tagId: newUuidV7(),
        ending: 'replaced',
        reasonCode: 'TAG.SYNTHETIC_REASON',
      }),
    ).rejects.toMatchObject({ code: 'PIECE.TAG_CODE_UNKNOWN' });
    // The founder's three reasons only say how the old tag ended, so each goes with its own ending.
    await expect(
      desk.reprintTag(real, {
        piece: piece.piece,
        tagId: newUuidV7(),
        ending: 'replaced',
        reasonCode: 'TAG.DESTROYED',
      }),
    ).rejects.toMatchObject({ code: 'PIECE.TAG_CODE_OTHER_ENDING' });
    const reprinted = await desk.reprintTag(real, {
      piece: piece.piece,
      tagId: newUuidV7(),
      ending: 'destroyed',
      reasonCode: 'TAG.DESTROYED',
    });
    expect(reprinted.tag).toMatchObject({ seq: 2 });
    await expect(
      desk.printTag(founder, { piece: piece.piece, tagId: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'PIECE.UNKNOWN' });
    denied = 'piece.edit';
    try {
      await expect(
        desk.printTag(real, { piece: piece.piece, tagId: newUuidV7() }),
      ).rejects.toBeInstanceOf(NotPermitted);
    } finally {
      denied = undefined;
    }
  });
});

/** A well-formed reference unique to a piece: ten symbols of its key, a last one, and the check. */
function toReference(piece: string): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const stem = piece.slice(-11, -1);
  for (const last of alphabet) {
    let value = 0n;
    for (const symbol of stem + last) value = value * 32n + BigInt(alphabet.indexOf(symbol));
    const check = `${alphabet}*~$=U`.charAt(Number(value % 37n));
    if (alphabet.includes(check)) return stem + last + check;
  }
  throw new Error('no reference');
}

describe('evidence about the object (1.38, DM-06 §08; decision 0058)', () => {
  it('reports a village piece ready, from the console or a phone, and refuses a clock too far out', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const reportId = newUuidV7();
    const online = await desk.reportReady(founder, {
      piece: piece.piece,
      reportId,
      ready: true,
      reasonCode: null,
      device: null,
    });
    expect(lastAsked).toMatchObject({
      permission: 'artisan.availability.confirm_on_behalf',
      scope: { cluster },
    });
    expect(online).toMatchObject({
      seq: 1,
      ready: true,
      reasonCode: null,
      actor: founder.actor,
      onBehalfOf: artisan,
      confidence: 'confirmed',
      deviceOccurredAt: null,
      clockOffsetMs: null,
    });
    expect(
      await desk.reportReady(founder, {
        piece: piece.piece,
        reportId,
        ready: true,
        reasonCode: null,
        device: null,
      }),
    ).toEqual(online);
    await expect(
      desk.reportReady(founder, {
        piece: piece.piece,
        reportId,
        ready: false,
        reasonCode: 'READY.SYNTHETIC_REASON',
        device: null,
      }),
    ).rejects.toMatchObject({ code: 'PIECE.CONFLICT' });
    // From a phone whose clock runs five minutes fast, telling of something an hour before it was
    // sent: kept as the phone said it, and dated by the offset the server measured.
    const sentAt = Date.now();
    const phone = await desk.reportReady(founder, {
      piece: piece.piece,
      reportId: newUuidV7(),
      ready: true,
      reasonCode: null,
      device: {
        occurredAt: new Date(sentAt + 300_000 - 3_600_000),
        clockAt: new Date(sentAt + 300_000),
      },
    });
    expect(phone).toMatchObject({ seq: 2, confidence: 'reported' });
    const offset = phone.clockOffsetMs ?? 0;
    expect(Math.abs(offset - 300_000)).toBeLessThan(60_000);
    expect((phone.deviceOccurredAt?.getTime() ?? 0) - phone.occurredAt.getTime()).toBe(offset);
    // A later report of an older moment never moves the latest readiness back.
    await desk.reportReady(founder, {
      piece: piece.piece,
      reportId: newUuidV7(),
      ready: true,
      reasonCode: null,
      device: { occurredAt: new Date(sentAt - 10 * 3_600_000), clockAt: new Date(sentAt) },
    });
    const [latest] = await sql(
      'SELECT last_ready_reported_at AS at FROM app.piece WHERE display_id = $1',
      [piece.piece],
    );
    expect(latest?.['at']).toEqual(online.occurredAt);
    const newer = await desk.reportReady(founder, {
      piece: piece.piece,
      reportId: newUuidV7(),
      ready: true,
      reasonCode: null,
      device: null,
    });
    const [moved] = await sql(
      'SELECT last_ready_reported_at AS at FROM app.piece WHERE display_id = $1',
      [piece.piece],
    );
    expect(moved?.['at']).toEqual(newer.occurredAt);
    await expect(
      desk.reportReady(founder, {
        piece: piece.piece,
        reportId: newUuidV7(),
        ready: true,
        reasonCode: null,
        device: { occurredAt: new Date(sentAt - 4 * 24 * 3_600_000), clockAt: new Date(sentAt) },
      }),
    ).rejects.toMatchObject({ code: 'PIECE.SKEW_EXCEEDED' });
    // A phone four days fast, consistently: the corrected time looks right, and its own claim,
    // which the event carries, is still four days out.
    const fast = new Date(sentAt + 4 * 24 * 3_600_000);
    await expect(
      desk.reportReady(founder, {
        piece: piece.piece,
        reportId: newUuidV7(),
        ready: true,
        reasonCode: null,
        device: { occurredAt: fast, clockAt: fast },
      }),
    ).rejects.toMatchObject({ code: 'PIECE.SKEW_EXCEEDED' });
    const notReady = await desk.reportReady(founder, {
      piece: piece.piece,
      reportId: newUuidV7(),
      ready: false,
      reasonCode: 'READY.SYNTHETIC_REASON',
      device: null,
    });
    expect(notReady).toMatchObject({ seq: 5, ready: false, reasonCode: 'READY.SYNTHETIC_REASON' });
    expect((await desk.listReadyReports(founder, piece.piece)).map(({ seq }) => seq)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    for (const [input, code] of [
      [{ ready: false, reasonCode: null }, 'PIECE.BAD_REPORT'],
      [{ ready: true, reasonCode: 'READY.SYNTHETIC_REASON' }, 'PIECE.BAD_REPORT'],
      [{ ready: false, reasonCode: 'READY.NOT_WRITTEN' }, 'PIECE.EVIDENCE_CODE_UNKNOWN'],
    ] as const) {
      await expect(
        desk.reportReady(founder, {
          piece: piece.piece,
          reportId: newUuidV7(),
          device: null,
          ...input,
        }),
      ).rejects.toMatchObject({ code });
    }
  });

  it('takes reports only for stock kept in the village', async () => {
    const atHub = await desk.createPiece(
      founder,
      newPiece({ stockPosture: 'hub_held', holdRules: ['fragile'] }),
    );
    await expect(
      desk.reportReady(founder, {
        piece: atHub.piece,
        reportId: newUuidV7(),
        ready: true,
        reasonCode: null,
        device: null,
      }),
    ).rejects.toMatchObject({ code: 'PIECE.NOT_VILLAGE_STOCK' });
    // A village piece on its way to the hub is no longer with its maker to report.
    const travelling = await desk.createPiece(founder, newPiece());
    await sql(`UPDATE app.piece SET location = 'in_transit_inbound' WHERE display_id = $1`, [
      travelling.piece,
    ]);
    await expect(
      desk.reportReady(founder, {
        piece: travelling.piece,
        reportId: newUuidV7(),
        ready: true,
        reasonCode: null,
        device: null,
      }),
    ).rejects.toMatchObject({ code: 'PIECE.NOT_WITH_ARTISAN' });
  });

  it('records condition notes, corrected by a new note that never forks, damage only with its photograph', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const other = await desk.createPiece(founder, newPiece());
    const note = (over: Partial<Parameters<PieceContract['recordConditionNote']>[1]> = {}) => ({
      piece: piece.piece,
      noteId: newUuidV7(),
      type: 'natural_variation' as const,
      severity: 'none' as const,
      reasonCode: 'COND.SYNTHETIC_CODE',
      asset: null,
      supersedes: null,
      ...over,
    });
    const first = note();
    const variation = await desk.recordConditionNote(founder, first);
    expect(lastAsked).toMatchObject({
      permission: 'piece.edit',
      scope: { cluster, craft: parseDisplayId(craft).id },
    });
    expect(variation).toMatchObject({ seq: 1, superseded: false, recordedBy: founder.actor });
    expect(await desk.recordConditionNote(founder, first)).toEqual(variation);
    await expect(
      desk.recordConditionNote(founder, { ...first, severity: 'cosmetic' }),
    ).rejects.toMatchObject({ code: 'PIECE.VARIATION_IS_NOT_A_DEFECT' });
    await expect(
      desk.recordConditionNote(founder, { ...first, reasonCode: 'COND.OTHER' }),
    ).rejects.toMatchObject({ code: 'PIECE.EVIDENCE_CODE_UNKNOWN' });
    await expect(
      desk.recordConditionNote(founder, note({ type: 'damage', severity: 'minor' })),
    ).rejects.toMatchObject({ code: 'PIECE.DAMAGE_NEEDS_PHOTO' });
    for (const wrong of [
      picture(other.piece),
      picture(piece.piece, 'piece_primary'),
      picture(piece.piece, 'condition_note', 'withdrawn'),
    ]) {
      await expect(
        desk.recordConditionNote(
          founder,
          note({ type: 'damage', severity: 'minor', asset: wrong }),
        ),
      ).rejects.toMatchObject({ code: 'PIECE.PHOTO_NOT_OF_PIECE' });
    }
    const photo = picture(piece.piece);
    const damage = await desk.recordConditionNote(
      founder,
      note({ type: 'damage', severity: 'minor', asset: photo }),
    );
    expect(damage).toMatchObject({ seq: 2, type: 'damage', asset: photo });
    const correction = await desk.recordConditionNote(
      founder,
      note({ type: 'damage', severity: 'cosmetic', asset: photo, supersedes: damage.noteId }),
    );
    expect(correction).toMatchObject({ seq: 3, supersedes: damage.noteId });
    await expect(
      desk.recordConditionNote(founder, note({ supersedes: damage.noteId })),
    ).rejects.toMatchObject({ code: 'PIECE.NOTE_SUPERSEDED' });
    await expect(
      desk.recordConditionNote(founder, note({ supersedes: newUuidV7() })),
    ).rejects.toMatchObject({ code: 'PIECE.UNKNOWN_NOTE' });
    const otherNote = await desk.recordConditionNote(founder, note({ piece: other.piece }));
    await expect(
      desk.recordConditionNote(founder, note({ supersedes: otherNote.noteId })),
    ).rejects.toMatchObject({ code: 'PIECE.UNKNOWN_NOTE' });
    expect(
      (await desk.listConditionNotes(founder, piece.piece)).map(({ seq, superseded }) => [
        seq,
        superseded,
      ]),
    ).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
    expect(
      (
        await sql(
          `SELECT envelope -> 'payload' ->> 'action' AS action FROM app.outbox
            WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'entity_id' = $1
            ORDER BY outbox_id`,
          [piece.piece],
        )
      ).map(({ action }) => action),
    ).toEqual(['created', 'condition_noted', 'condition_noted', 'condition_noted']);
  });

  it('gives a real account no synthetic code, so no real note or not-ready report exists yet', async () => {
    expect(await desk.evidenceCodes(real)).toEqual({
      condition: [],
      notReady: [],
      retirement: [],
      synthetic: false,
    });
    expect(await desk.evidenceCodes(founder)).toEqual({
      condition: ['COND.SYNTHETIC_CODE'],
      notReady: ['READY.SYNTHETIC_REASON'],
      retirement: ['PIECE.SYNTHETIC_WITHDRAWAL'],
      synthetic: true,
    });
    const piece = await desk.createPiece(real, newPiece());
    await expect(
      desk.recordConditionNote(real, {
        piece: piece.piece,
        noteId: newUuidV7(),
        type: 'intake',
        severity: 'none',
        reasonCode: 'COND.SYNTHETIC_CODE',
        asset: null,
        supersedes: null,
      }),
    ).rejects.toMatchObject({ code: 'PIECE.EVIDENCE_CODE_UNKNOWN' });
    await expect(desk.listConditionNotes(founder, piece.piece)).rejects.toMatchObject({
      code: 'PIECE.UNKNOWN',
    });
  });
});

const consumerOf = (group: string) => {
  const found = running?.consumers?.find((consumer) => consumer.group === group);
  if (found === undefined) throw new Error(`Expected ${group}`);
  return found;
};

/** Media's decision about a primary photograph of a piece, as Piece receives it. */
function photoEvent(
  kind: 'approved' | 'withdrawn',
  piece: string,
  asset: string = toDisplayId('asset', newId('asset')),
  usage: 'piece_primary' | 'work_in_progress' = 'piece_primary',
) {
  const context = { actor: founder.actor, correlationId: founder.correlationId, isSynthetic: true };
  const subject = { usage, subject_kind: 'piece' as const, subject_id: parseDisplayId(piece).id };
  const draft =
    kind === 'approved'
      ? AssetApproved.create({
          aggregateId: asset,
          context,
          payload: { ...subject, cdn_prefix: `pub/${newUuidV7()}/`, profiles: ['card'] },
        })
      : AssetWithdrawn.create({
          aggregateId: asset,
          context,
          payload: { ...subject, reason_code: 'MEDIA.TAKEDOWN' },
        });
  return { ...draft, recorded_at: rfc3339(new Date()) };
}

const pieceEvents = async (piece: string) =>
  (
    await sql(
      `SELECT event_type, envelope -> 'payload' AS payload FROM app.outbox
        WHERE aggregate_id = $1 AND event_type <> 'PieceCreated' ORDER BY outbox_id`,
      [piece],
    )
  ).map(({ event_type: type, payload }) => ({ type, payload }));

/** A piece made ready to be offered, and listed, by hand: listing itself is Catalogue's (1.46). */
async function listedByHand(piece: string): Promise<void> {
  await sql(
    `UPDATE app.piece SET verification_ref = $2, primary_asset_ref = $3,
       primary_asset_approved_id = $3, primary_asset_approval_event_id = $4,
       shop_price_minor = 100000, pricing_rule_version_ref = $4, state = 'documented'
     WHERE display_id = $1`,
    [piece, toReference(piece), newUuidV7(), newUuidV7()],
  );
  await sql(`UPDATE app.piece SET state = 'listed' WHERE display_id = $1`, [piece]);
}

describe("the piece's events and the transitions it makes itself (1.39, DM-06 §03, §13)", () => {
  it('publishes a ready report as field-observed, with the maker and the measured offset', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const sentAt = Date.now();
    const report = await desk.reportReady(founder, {
      piece: piece.piece,
      reportId: newUuidV7(),
      ready: true,
      reasonCode: null,
      device: { occurredAt: new Date(sentAt - 3_600_000), clockAt: new Date(sentAt) },
    });
    const [event] = await sql(
      `SELECT envelope FROM app.outbox WHERE aggregate_id = $1 AND event_type = 'PieceReadyReported'`,
      [piece.piece],
    );
    const envelope = event?.['envelope'] as Record<string, unknown>;
    expect(envelope).toMatchObject({
      actor: founder.actor,
      on_behalf_of: artisan,
      occurred_at: rfc3339(report.occurredAt),
      client_occurred_at: rfc3339(new Date(sentAt - 3_600_000)),
      payload: {
        piece_ref: piece.piece,
        artisan_ref: artisan,
        cluster_ref: cluster,
        report_seq: 1,
        ready: true,
        reason_code: null,
        clock_offset_ms: report.clockOffsetMs,
      },
    });
  });

  it('is documented only with its reference and an approved primary photograph, and says so', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    await expect(desk.completeDocumentation(founder, piece.piece)).rejects.toMatchObject({
      code: 'PIECE.NO_REFERENCE_YET',
    });
    await keeper().handle(minted(piece.piece, toReference(piece.piece)));
    await expect(desk.completeDocumentation(founder, piece.piece)).rejects.toMatchObject({
      code: 'PIECE.NO_PRIMARY_PHOTO',
    });
    const photo = consumerOf('piece.primary_photo');
    // A work-in-progress picture is not the primary photograph.
    expect(
      await photo.handle(photoEvent('approved', piece.piece, undefined, 'work_in_progress')),
    ).toBe('handled');
    expect((await desk.viewPiece(founder, piece.piece)).primaryAsset).toBeNull();
    const approved = photoEvent('approved', piece.piece);
    expect(await photo.handle(approved)).toBe('handled');
    expect(await photo.handle(approved)).toBe('duplicate');
    expect((await desk.viewPiece(founder, piece.piece)).primaryAsset).toBe(approved.aggregate_id);
    const documented = await desk.completeDocumentation(founder, piece.piece);
    expect(lastAsked).toMatchObject({
      permission: 'piece.edit',
      scope: { cluster, craft: parseDisplayId(craft).id },
    });
    expect(documented.state).toBe('documented');
    expect(await desk.completeDocumentation(founder, piece.piece)).toEqual(documented);
    expect(await pieceEvents(piece.piece)).toEqual([
      {
        type: 'PieceStateChanged',
        payload: {
          piece_ref: piece.piece,
          from_state: 'draft',
          to_state: 'documented',
          reason_code: null,
        },
      },
    ]);
  });

  it('takes a withdrawn primary photograph off the piece, and unlists it when listed', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const photo = consumerOf('piece.primary_photo');
    const older = photoEvent('approved', piece.piece);
    const current = photoEvent('approved', piece.piece);
    await photo.handle(older);
    await photo.handle(current);
    // The older picture withdrawn: the piece still shows the current one.
    expect(await photo.handle(photoEvent('withdrawn', piece.piece, older.aggregate_id))).toBe(
      'handled',
    );
    expect((await desk.viewPiece(founder, piece.piece)).primaryAsset).toBe(current.aggregate_id);
    const listed = await desk.createPiece(founder, newPiece());
    await listedByHand(listed.piece);
    const [shown] = await sql(
      'SELECT primary_asset_ref AS asset FROM app.piece WHERE display_id = $1',
      [listed.piece],
    );
    const asset = toDisplayId('asset', String(shown?.['asset']) as Id<'asset'>);
    expect(await photo.handle(photoEvent('withdrawn', listed.piece, asset))).toBe('handled');
    expect(await desk.viewPiece(founder, listed.piece)).toMatchObject({
      state: 'documented',
      primaryAsset: null,
    });
    expect(await pieceEvents(listed.piece)).toEqual([
      {
        type: 'PieceStateChanged',
        payload: {
          piece_ref: listed.piece,
          from_state: 'listed',
          to_state: 'documented',
          reason_code: null,
        },
      },
    ]);
    // A test account's picture never becomes a real piece's.
    const realPiece = await desk.createPiece(real, newPiece());
    expect(await photo.handle(photoEvent('approved', realPiece.piece))).toBe('handled');
    expect((await desk.viewPiece(real, realPiece.piece)).primaryAsset).toBeNull();
    // A picture of a piece this service never held attaches to nothing, and holds nothing up.
    const nowhere = toDisplayId('piece', newId('piece'));
    expect(await photo.handle(photoEvent('approved', nowhere))).toBe('handled');
    expect(await sql('SELECT 1 FROM app.piece WHERE display_id = $1', [nowhere])).toEqual([]);
  });

  it('unlists only a suspended maker’s listed pieces', async () => {
    const mine = await desk.createPiece(founder, newPiece());
    const draft = await desk.createPiece(founder, newPiece());
    await listedByHand(mine.piece);
    const elsewhere = toDisplayId('artisan', newId('artisan'));
    const statusEvent = (maker: string, status: 'paused' | 'suspended') => ({
      ...ArtisanStatusChanged.create({
        aggregateId: maker,
        context: { actor: founder.actor, correlationId: founder.correlationId, isSynthetic: true },
        payload: { status, reason_code: 'ARTISAN.SYNTHETIC' },
      }),
      recorded_at: rfc3339(new Date()),
    });
    const suspension = consumerOf('piece.maker_status');
    expect(await suspension.handle(statusEvent(artisan, 'paused'))).toBe('handled');
    expect(await suspension.handle(statusEvent(elsewhere, 'suspended'))).toBe('handled');
    expect((await desk.viewPiece(founder, mine.piece)).state).toBe('listed');
    expect(await suspension.handle(statusEvent(artisan, 'suspended'))).toBe('handled');
    expect((await desk.viewPiece(founder, mine.piece)).state).toBe('documented');
    expect((await desk.viewPiece(founder, draft.piece)).state).toBe('draft');
    expect((await pieceEvents(mine.piece)).map(({ type }) => type)).toEqual(['PieceStateChanged']);
  });

  it('is withdrawn for a written reason, retired and never deleted, and says so', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    await expect(
      desk.retirePiece(founder, { piece: piece.piece, reasonCode: 'PIECE.NOT_WRITTEN' }),
    ).rejects.toMatchObject({ code: 'PIECE.EVIDENCE_CODE_UNKNOWN' });
    const retired = await desk.retirePiece(founder, {
      piece: piece.piece,
      reasonCode: 'PIECE.SYNTHETIC_WITHDRAWAL',
    });
    expect(lastAsked).toMatchObject({
      permission: 'piece.retire',
      scope: { cluster, craft: parseDisplayId(craft).id },
    });
    expect(retired.state).toBe('retired');
    expect(
      await desk.retirePiece(founder, {
        piece: piece.piece,
        reasonCode: 'PIECE.SYNTHETIC_WITHDRAWAL',
      }),
    ).toEqual(retired);
    expect(await pieceEvents(piece.piece)).toEqual([
      {
        type: 'PieceRetired',
        payload: {
          piece_ref: piece.piece,
          from_state: 'draft',
          reason_code: 'PIECE.SYNTHETIC_WITHDRAWAL',
        },
      },
    ]);
    expect((await desk.evidenceCodes(founder)).retirement).toEqual(['PIECE.SYNTHETIC_WITHDRAWAL']);
    expect((await desk.evidenceCodes(real)).retirement).toEqual([]);
    // A piece written off has no way out, and is told so in words, not by the schema's matrix.
    const lost = await desk.createPiece(founder, newPiece());
    await sql(`UPDATE app.piece SET state = 'documented' WHERE display_id = $1`, [lost.piece]);
    await sql(
      `UPDATE app.piece SET state = 'written_off', state_reason_code = 'LOSS.SYNTHETIC'
        WHERE display_id = $1`,
      [lost.piece],
    );
    await expect(
      desk.retirePiece(founder, { piece: lost.piece, reasonCode: 'PIECE.SYNTHETIC_WITHDRAWAL' }),
    ).rejects.toMatchObject({ code: 'PIECE.WRONG_STATE' });
  });
});

describe('the price, and the page Catalogue publishes (1.46, 1.51; decisions 0057, 0066)', () => {
  it('takes a price typed by a person, after step-up, under pricing.bands@1, never below the payout', async () => {
    const piece = await desk.createPiece(founder, newPiece());
    const priced = await desk.setPrice(founder, { piece: piece.piece, priceMinor: '250000' });
    expect(lastAsked).toMatchObject({
      permission: 'piece.price.set',
      stepUp: true,
      scope: { cluster, craft: parseDisplayId(craft).id },
    });
    expect(priced).toMatchObject({ shopPriceMinor: '250000', pricingVersion: 'pricing.bands@1' });
    expect(await desk.setPrice(founder, { piece: piece.piece, priceMinor: '250000' })).toEqual(
      priced,
    );
    await sql(
      `UPDATE app.piece SET agreed_payout_minor = 200000, payout_rate_version_ref = $2
                WHERE display_id = $1`,
      [piece.piece, newUuidV7()],
    );
    await expect(
      desk.setPrice(founder, { piece: piece.piece, priceMinor: '150000' }),
    ).rejects.toMatchObject({ code: 'PIECE.PRICE_BELOW_PAYOUT' });
    for (const wrong of ['0', '12345', '-100', '100.00', '1e5']) {
      await expect(
        desk.setPrice(founder, { piece: piece.piece, priceMinor: wrong }),
      ).rejects.toMatchObject({
        code: 'PIECE.BAD_PRICE',
      });
    }
    expect(
      await sql(
        `SELECT envelope -> 'payload' -> 'after' AS after FROM app.outbox
          WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'action' = 'price_set'
            AND envelope -> 'payload' ->> 'entity_id' = $1`,
        [piece.piece],
      ),
    ).toEqual([{ after: { shop_price_minor: '250000', pricing_version: 'pricing.bands@1' } }]);
    // A listed piece is unlisted to be repriced.
    const listed = await desk.createPiece(founder, newPiece());
    await listedByHand(listed.piece);
    await expect(
      desk.setPrice(founder, { piece: listed.piece, priceMinor: '300000' }),
    ).rejects.toMatchObject({ code: 'PIECE.WRONG_STATE' });
  });

  it('is listed when its page is published and unlisted when it is unpublished, if it can be', async () => {
    const ready = await desk.createPiece(founder, newPiece());
    await listedByHand(ready.piece);
    await sql(`UPDATE app.piece SET state = 'documented' WHERE display_id = $1`, [ready.piece]);
    const notReady = await desk.createPiece(founder, newPiece());
    const listingEvent = (kind: 'published' | 'unpublished', piece: string) => {
      const payload = {
        listing_kind: 'unique' as const,
        piece_ref: piece,
        sibling_set_ref: null,
        craft_ref: craft,
        category_id: newUuidV7(),
        slug: 'sample-listing',
      };
      const context = {
        actor: founder.actor,
        correlationId: founder.correlationId,
        isSynthetic: true,
      };
      const aggregateId = toDisplayId('listing', newId('listing'));
      const draft =
        kind === 'published'
          ? ListingPublished.create({ aggregateId, context, payload })
          : ListingUnpublished.create({
              aggregateId,
              context,
              payload: { ...payload, reason_code: 'LISTING.SYNTHETIC_REASON' },
            });
      return { ...draft, recorded_at: rfc3339(new Date()) };
    };
    const state = consumerOf('piece.listing_state');
    const published = listingEvent('published', ready.piece);
    expect(await state.handle(published)).toBe('handled');
    expect(await state.handle(published)).toBe('duplicate');
    expect((await desk.viewPiece(founder, ready.piece)).state).toBe('listed');
    expect((await pieceEvents(ready.piece)).at(-1)).toEqual({
      type: 'PieceListed',
      payload: { piece_ref: ready.piece, from_state: 'documented', craft_ref: craft },
    });
    // A draft piece, unpriced and unphotographed, is left as it is.
    expect(await state.handle(listingEvent('published', notReady.piece))).toBe('handled');
    expect((await desk.viewPiece(founder, notReady.piece)).state).toBe('draft');
    expect(await state.handle(listingEvent('unpublished', ready.piece))).toBe('handled');
    expect((await desk.viewPiece(founder, ready.piece)).state).toBe('documented');
    expect((await pieceEvents(ready.piece)).at(-1)).toMatchObject({
      type: 'PieceStateChanged',
      payload: { from_state: 'listed', to_state: 'documented' },
    });
  });
});

describe("the maker's agreed payout, for the ledger (2.27, 2.28; DM-06 §07)", () => {
  it("pins the maker's rate for the craft that day, once, and tells the ledger", async () => {
    const piece = await desk.createPiece(founder, newPiece());
    await expect(desk.agreePayout(founder, piece.piece)).rejects.toMatchObject({
      code: 'PIECE.NO_RATE',
    });
    const version = newUuidV7();
    rates.set(`${artisan} ${craft}`, { rateVersion: version, rateMinor: 110_500n });
    const agreed = await desk.agreePayout(founder, piece.piece);
    expect(agreed.agreedPayoutMinor).toBe('110500');
    expect(lastAsked).toMatchObject({ permission: 'piece.edit', scope: { cluster } });
    expect(rateDays.at(-1)).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    // The rate changes; what was agreed does not.
    rates.set(`${artisan} ${craft}`, { rateVersion: newUuidV7(), rateMinor: 90_000n });
    expect(await desk.agreePayout(founder, piece.piece)).toEqual(agreed);
    // Asked again with no rate at all today, what was agreed still stands, and Artisan is not asked.
    rates.delete(`${artisan} ${craft}`);
    const askedBefore = rateDays.length;
    expect(await desk.agreePayout(founder, piece.piece)).toEqual(agreed);
    expect(rateDays).toHaveLength(askedBefore);
    const terms = termsOf;
    const unagreed = await desk.createPiece(founder, newPiece());
    expect(await terms.terms([piece.piece, unagreed.piece, 'piece_x'])).toEqual([
      { piece: piece.piece, artisan, payoutMinor: 110_500n, rateVersion: version },
    ]);
    expect(await terms.terms([])).toEqual([]);
    expect(
      await sql(
        `SELECT envelope -> 'payload' -> 'after' AS after FROM app.outbox
          WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'action' = 'payout_agreed'
            AND envelope -> 'payload' ->> 'entity_id' = $1`,
        [piece.piece],
      ),
    ).toEqual([{ after: { agreed_payout_minor: '110500', rate_version_id: version } }]);
  });

  it('is never below a price already set, and never once the piece is gone', async () => {
    rates.set(`${artisan} ${craft}`, { rateVersion: newUuidV7(), rateMinor: 300_000n });
    const priced = await desk.createPiece(founder, newPiece());
    await desk.setPrice(founder, { piece: priced.piece, priceMinor: '250000' });
    await expect(desk.agreePayout(founder, priced.piece)).rejects.toMatchObject({
      code: 'PIECE.PRICE_BELOW_PAYOUT',
    });
    const sold = await desk.createPiece(founder, newPiece());
    await sql(
      `UPDATE app.piece SET state = 'retired', state_reason_code = 'PIECE.SYNTHETIC'
        WHERE display_id = $1`,
      [sold.piece],
    );
    await expect(desk.agreePayout(founder, sold.piece)).rejects.toMatchObject({
      code: 'PIECE.WRONG_STATE',
    });
    await expect(desk.agreePayout(founder, 'piece_x')).rejects.toMatchObject({
      code: 'PIECE.UNKNOWN',
    });
  });
});

describe('what the buyer site reads of a piece (1.52, 1.55)', () => {
  it('shows a listed piece and a sold one, as a word and never a count, and nothing else', async () => {
    const listed = await desk.createPiece(founder, newPiece());
    await listedByHand(listed.piece);
    const draft = await desk.createPiece(founder, newPiece());
    const sold = await desk.createPiece(founder, newPiece({ dimensionsMm: null, weightG: null }));
    await listedByHand(sold.piece);
    // DM-06 mirrors reserved and sold from Availability: each move carries its event (stage 3).
    for (const state of ['reserved', 'sold']) {
      await sql(
        `UPDATE app.piece SET state = $2, reservation_ref = coalesce(reservation_ref, $3),
           availability_event_id = $4, availability_event_seq = availability_event_seq + 1
         WHERE display_id = $1`,
        [sold.piece, state, newUuidV7(), newUuidV7()],
      );
    }
    const view = { includeSynthetic: true };
    const found = await shop.pieces([listed.piece, draft.piece, sold.piece, 'not-a-piece'], view);
    const byRef = new Map(found.map((piece) => [piece.piece, piece]));
    expect(byRef.has(draft.piece)).toBe(false);
    const [row] = await sql(
      `SELECT verification_ref, primary_asset_approved_id FROM app.piece WHERE display_id = $1`,
      [listed.piece],
    );
    expect(byRef.get(listed.piece)).toEqual({
      piece: listed.piece,
      availability: 'available',
      soldAt: null,
      heldAt: 'maker',
      shopPriceMinor: '100000',
      verificationRef: row?.['verification_ref'],
      primaryAsset: toDisplayId('asset', row?.['primary_asset_approved_id'] as Id<'asset'>),
      dimensionsMm: { length: 300, width: 200, height: 150 },
      weightG: 1200,
      isSynthetic: true,
    });
    expect(byRef.get(sold.piece)).toMatchObject({
      availability: 'sold',
      soldAt: expect.any(Date),
      dimensionsMm: null,
      weightG: null,
    });
    // At the hub, a piece is promised sooner (README §9).
    for (const location of ['in_transit_inbound', 'at_hub']) {
      await sql(`UPDATE app.piece SET location = $2 WHERE display_id = $1`, [
        listed.piece,
        location,
      ]);
    }
    expect((await shop.pieces([listed.piece], view))[0]?.heldAt).toBe('hub');
    // A test account's piece is never shown to buyers in production.
    expect(await shop.pieces([listed.piece], { includeSynthetic: false })).toEqual([]);
    expect(await shop.pieces([], view)).toEqual([]);
  });
});

describe('a piece and its batch (2.02, DM-06 §04, DM-08 §12)', () => {
  const departed = (pieces: readonly string[], synthetic = true) => {
    const batch = toDisplayId('batch', newId('batch'));
    const left = new Date(Date.now() - 3_600_000);
    return {
      ...BatchDispatched.create({
        aggregateId: batch,
        context: {
          actor: founder.actor,
          correlationId: founder.correlationId,
          isSynthetic: synthetic,
        },
        occurredAt: left,
        clientOccurredAt: left,
        payload: {
          batch_ref: batch,
          cluster_ref: cluster,
          transport_mode: 'bus_parcel',
          dispatched_at: rfc3339(left),
          clock_offset_ms: 0,
          lines: pieces.map((piece_ref) => ({
            line_ref: newUuidV7(),
            piece_ref,
            line_kind: 'new_stock' as const,
          })),
        },
      }),
      recorded_at: rfc3339(new Date()),
    };
  };

  it('tells Logistics of every piece it holds, and which are still with their makers', async () => {
    const home = newUuidV7();
    const [here, gone, other] = [
      await desk.createPiece(founder, newPiece()),
      await desk.createPiece(founder, newPiece({ weightG: null })),
      await desk.createPiece(founder, newPiece()),
    ];
    for (const { piece } of [here, gone]) {
      await sql('UPDATE app.piece SET cluster_id = $2 WHERE display_id = $1', [piece, home]);
    }
    await sql(`UPDATE app.piece SET location = 'in_transit_inbound' WHERE display_id = $1`, [
      gone.piece,
    ]);
    const told = await travel.pieces([gone.piece, here.piece, 'not-a-piece', other.piece]);
    expect(told).toHaveLength(3);
    expect(told.find(({ piece }) => piece === gone.piece)).toEqual({
      piece: gone.piece,
      artisan,
      craft,
      clusterId: home,
      state: 'draft',
      location: 'in_transit_inbound',
      stockPosture: 'village_held',
      weightG: null,
      verificationRef: null,
      isSynthetic: true,
    });
    expect(await travel.pieces([])).toEqual([]);
    const village = await travel.inVillage(home, { synthetic: true });
    expect(village.map(({ piece }) => piece)).toEqual([here.piece]);
    expect(await travel.inVillage(home, { synthetic: false })).toEqual([]);
  });

  it('is on the road once its batch has left, and says so; one moved since stays', async () => {
    const [first, second, atHub] = [
      await desk.createPiece(founder, newPiece()),
      await desk.createPiece(founder, newPiece()),
      await desk.createPiece(founder, newPiece()),
    ];
    for (const location of ['in_transit_inbound', 'at_hub']) {
      await sql('UPDATE app.piece SET location = $2 WHERE display_id = $1', [
        atHub.piece,
        location,
      ]);
    }
    const road = consumerOf('piece.batch_departure');
    const event = departed([first.piece, second.piece, atHub.piece]);
    expect(await road.handle(event)).toBe('handled');
    expect(await road.handle(event)).toBe('duplicate');
    const where = async (piece: string) => (await desk.viewPiece(founder, piece)).location;
    expect([await where(first.piece), await where(second.piece), await where(atHub.piece)]).toEqual(
      ['in_transit_inbound', 'in_transit_inbound', 'at_hub'],
    );
    expect((await desk.viewPiece(founder, first.piece)).state).toBe('draft');
    expect(await pieceEvents(first.piece)).toEqual([
      {
        type: 'PieceLocationChanged',
        payload: {
          piece_ref: first.piece,
          from_location: 'with_artisan',
          to_location: 'in_transit_inbound',
        },
      },
    ]);
    const [audit] = await sql(
      `SELECT envelope ->> 'actor' AS actor, envelope -> 'payload' ->> 'action' AS action
         FROM app.outbox WHERE event_type = 'AuditRecorded'
          AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id DESC LIMIT 1`,
      [first.piece],
    );
    expect(audit).toEqual({ actor: 'system:piece.recorder', action: 'moved' });
    // A real batch never moves a test account's piece.
    const mine = await desk.createPiece(founder, newPiece());
    await road.handle(departed([mine.piece], false));
    expect(await where(mine.piece)).toBe('with_artisan');
  });
});

describe('what the hub says of a piece (2.10, 2.11, 2.14; DM-06 §03, §04, §13)', () => {
  const hubSays = (piece: string, synthetic = true) => {
    const context = {
      actor: founder.actor,
      correlationId: founder.correlationId,
      isSynthetic: synthetic,
    };
    const at = new Date(Date.now() - 600_000);
    const sent = <T extends object>(draft: T) => ({ ...draft, recorded_at: rfc3339(new Date()) });
    const seen = {
      piece_ref: piece,
      qc_ref: toDisplayId('qc', newId('qc')),
      attempt_no: 1,
      craft_ref: craft,
      checklist_version: 'qc.checklist.sample@1',
      items_checked: 3,
      inspector: founder.actor,
      inspected_at: rfc3339(at),
    };
    return {
      received: () =>
        sent(
          ItemReceived.create({
            aggregateId: piece,
            context,
            occurredAt: at,
            clientOccurredAt: at,
            payload: {
              piece_ref: piece,
              hub_ref: newUuidV7(),
              hub_code: 'SAMPLE_HUB',
              bin_code: 'IN-01-01',
              arrival_kind: 'direct_drop',
              condition: 'sound',
              batch_ref: null,
              line_ref: null,
              received_at: rfc3339(at),
              clock_offset_ms: 0,
            },
          }),
        ),
      passed: () =>
        sent(
          QCPassed.create({
            aggregateId: piece,
            context,
            payload: { ...seen, reason_code: 'QC.PASSED' },
          }),
        ),
      failed: (verdict: 'failed_minor' | 'failed_major') =>
        sent(
          QCFailed.create({
            aggregateId: piece,
            context,
            payload: {
              ...seen,
              reason_code: 'QC.SAMPLE_CRACK',
              verdict,
              findings: [
                {
                  code: 'QC.SAMPLE_CRACK',
                  severity: verdict === 'failed_major' ? 'major' : 'minor',
                  item: 'rim',
                },
              ],
              photo_ref: null,
            },
          }),
        ),
      dispatched: () =>
        sent(
          ItemDispatched.create({
            aggregateId: piece,
            context,
            payload: {
              piece_ref: piece,
              hub_ref: newUuidV7(),
              courier_code: null,
              awb: null,
              dispatched_at: rfc3339(at),
            },
          }),
        ),
    };
  };
  const hub = () => consumerOf('piece.hub_record');
  const moves = async (piece: string) =>
    (await pieceEvents(piece)).map(({ type, payload }) => {
      const said = payload as Record<string, string>;
      return type === 'PieceLocationChanged'
        ? `${String(said['from_location'])} > ${String(said['to_location'])}`
        : type;
    });
  const held = async (piece: string) =>
    (
      await sql(
        'SELECT location, state, has_been_at_hub AS held FROM app.piece WHERE display_id = $1',
        [piece],
      )
    )[0];

  it('is at the hub once received, by every step the matrix holds, and has been held for good', async () => {
    const { piece } = await desk.createPiece(founder, newPiece());
    const says = hubSays(piece);
    const event = says.received();
    expect(await hub().handle(event)).toBe('handled');
    expect(await hub().handle(event)).toBe('duplicate');
    expect(await held(piece)).toEqual({ location: 'at_hub', state: 'draft', held: true });
    expect(await moves(piece)).toEqual([
      'with_artisan > in_transit_inbound',
      'in_transit_inbound > at_hub',
    ]);
    // An inspection of a piece already there moves nothing.
    await hub().handle(says.passed());
    expect(await moves(piece)).toHaveLength(2);
    // A real hub never moves a test account's piece.
    const other = await desk.createPiece(founder, newPiece());
    await hub().handle(hubSays(other.piece, false).received());
    expect(await held(other.piece)).toMatchObject({ location: 'with_artisan', held: false });
  });

  it('is at the hub again when it is inspected after its rework, since it is received only once', async () => {
    const { piece } = await desk.createPiece(founder, newPiece());
    const says = hubSays(piece);
    await hub().handle(says.received());
    await hub().handle(says.failed('failed_minor'));
    for (const location of ['in_transit_return', 'with_artisan', 'in_transit_inbound']) {
      await sql('UPDATE app.piece SET location = $2 WHERE display_id = $1', [piece, location]);
    }
    await hub().handle(says.passed());
    expect(await held(piece)).toMatchObject({ location: 'at_hub', state: 'draft' });
  });

  it('is rejected for a major failure, off the shop first when it was on it; never for a minor one', async () => {
    const { piece } = await desk.createPiece(founder, newPiece());
    await listedByHand(piece);
    const says = hubSays(piece);
    await hub().handle(says.received());
    await hub().handle(says.failed('failed_minor'));
    expect(await held(piece)).toMatchObject({ state: 'listed' });
    await hub().handle(says.failed('failed_major'));
    expect(await held(piece)).toMatchObject({ state: 'rejected', location: 'at_hub' });
    expect(
      (await pieceEvents(piece)).flatMap(({ type, payload }) =>
        type === 'PieceStateChanged' ? [payload] : [],
      ),
    ).toEqual([
      { piece_ref: piece, from_state: 'listed', to_state: 'documented', reason_code: null },
      {
        piece_ref: piece,
        from_state: 'documented',
        to_state: 'rejected',
        reason_code: 'QC.SAMPLE_CRACK',
      },
    ]);
    // One never offered stays a draft: DM-06 holds no way from draft to rejected.
    const draft = await desk.createPiece(founder, newPiece());
    await hub().handle(hubSays(draft.piece).failed('failed_major'));
    expect(await held(draft.piece)).toMatchObject({ state: 'draft', location: 'at_hub' });
  });

  it('leaves with the courier, and is dispatched when it was in fulfilment', async () => {
    const [sold, unsold] = [
      (await desk.createPiece(founder, newPiece())).piece,
      (await desk.createPiece(founder, newPiece())).piece,
    ];
    await listedByHand(sold);
    for (const state of ['reserved', 'sold']) {
      await sql(
        `UPDATE app.piece SET state = $2, reservation_ref = coalesce(reservation_ref, $3),
           availability_event_id = $4, availability_event_seq = availability_event_seq + 1
         WHERE display_id = $1`,
        [sold, state, newUuidV7(), newUuidV7()],
      );
    }
    await sql(`UPDATE app.piece SET state = 'in_fulfilment' WHERE display_id = $1`, [sold]);
    for (const piece of [sold, unsold]) await hub().handle(hubSays(piece).received());
    await hub().handle(hubSays(sold).dispatched());
    expect(await held(sold)).toMatchObject({ location: 'with_courier', state: 'dispatched' });
    await hub().handle(hubSays(unsold).dispatched());
    expect(await held(unsold)).toMatchObject({ location: 'with_courier', state: 'draft' });
  });
});

describe('what Availability decided about a piece (DM-06 §03, §13; decision 0089)', () => {
  const availability = () => consumerOf('piece.availability');
  const ctx = {
    actor: 'system:availability.hold_sweeper',
    correlationId: founder.correlationId,
    isSynthetic: true,
  };
  const told = (draft: Omit<Envelope, 'recorded_at'>): Envelope => ({
    ...draft,
    recorded_at: rfc3339(new Date()),
  });
  const reservation = () => toDisplayId('resv', newId('resv'));
  const reserved = (piece: string, resv: string, seq: number) =>
    told(
      PiecesReserved.create({
        aggregateId: resv,
        context: ctx,
        payload: {
          origin: 'cart_hold',
          holder_cart_id: newUuidV7(),
          holder_corporate_order_ref: null,
          sibling_set_ref: null,
          hold_expires_at: rfc3339(new Date()),
          pieces: [{ piece_ref: piece, seq }],
        },
      }),
    );
  const confirmed = (piece: string, resv: string, seq: number) =>
    told(
      ReservationConfirmed.create({
        aggregateId: resv,
        context: ctx,
        payload: {
          origin: 'cart_hold',
          order_ref: toDisplayId('order', newId('order')),
          payment_intent_ref: toDisplayId('pay', newId('pay')),
          capture_event_id: newUuidV7(),
          rebind_of_ref: null,
          substitutes_ref: null,
          pieces: [{ piece_ref: piece, seq }],
        },
      }),
    );
  const expired = (piece: string, resv: string, seq: number) =>
    told(
      ReservationExpired.create({
        aggregateId: resv,
        context: ctx,
        payload: { reason_code: 'RESV.HOLD_TTL', pieces: [{ piece_ref: piece, seq }] },
      }),
    );
  const released = (piece: string, resv: string, seq: number) =>
    told(
      ReservationReleased.create({
        aggregateId: resv,
        context: ctx,
        payload: {
          reason_code: 'RESV.ORDER_CANCELLED',
          closed_from: 'confirmed',
          payment_failure_class: null,
          pieces: [{ piece_ref: piece, seq }],
        },
      }),
    );
  const mirror = async (piece: string) =>
    (
      await sql(
        `SELECT state, reservation_ref, availability_event_seq, availability_event_id
           FROM app.piece WHERE display_id = $1`,
        [piece],
      )
    )[0];
  const listedPiece = async () => {
    const { piece } = await desk.createPiece(founder, newPiece());
    await listedByHand(piece);
    return piece;
  };

  it('reserves, sells, and returns a piece to sale as each event arrives in turn', async () => {
    const piece = await listedPiece();
    const resv = reservation();
    const first = reserved(piece, resv, 1);
    expect(await availability().handle(first)).toBe('handled');
    expect(await mirror(piece)).toMatchObject({
      state: 'reserved',
      reservation_ref: parseDisplayId(resv).id,
      availability_event_seq: '1',
      availability_event_id: first.event_id,
    });
    await availability().handle(confirmed(piece, resv, 2));
    expect((await mirror(piece))?.['state']).toBe('sold');
    await availability().handle(released(piece, resv, 3));
    expect(await mirror(piece)).toMatchObject({
      state: 'listed',
      reservation_ref: null,
      availability_event_seq: '3',
    });
    expect(
      (await pieceEvents(piece)).map(({ payload }) => {
        const { from_state: from, to_state: to } = payload as {
          from_state: string;
          to_state: string;
        };
        return [from, to];
      }),
    ).toEqual([
      ['listed', 'reserved'],
      ['reserved', 'sold'],
      ['sold', 'listed'],
    ]);
  });

  it('holds an event that comes ahead of its turn, and applies it when its turn comes', async () => {
    const piece = await listedPiece();
    const resv = reservation();
    await availability().handle(expired(piece, resv, 2));
    expect(await mirror(piece)).toMatchObject({ state: 'listed', availability_event_seq: '0' });
    expect(
      await sql(
        `SELECT h.availability_event_seq FROM app.availability_event_held h
           JOIN app.piece p USING (piece_id) WHERE p.display_id = $1`,
        [piece],
      ),
    ).toEqual([{ availability_event_seq: '2' }]);
    await availability().handle(reserved(piece, resv, 1));
    expect(await mirror(piece)).toMatchObject({
      state: 'listed',
      reservation_ref: null,
      availability_event_seq: '2',
    });
    expect(
      await sql(
        `SELECT 1 FROM app.availability_event_held h JOIN app.piece p USING (piece_id)
          WHERE p.display_id = $1`,
        [piece],
      ),
    ).toEqual([]);
  });

  it('skips an event already applied or overtaken', async () => {
    const piece = await listedPiece();
    const resv = reservation();
    await availability().handle(reserved(piece, resv, 1));
    await availability().handle(expired(piece, resv, 2));
    await availability().handle(reserved(piece, reservation(), 1));
    expect(await mirror(piece)).toMatchObject({ state: 'listed', availability_event_seq: '2' });
  });

  it('keeps the state of a piece no longer listed, and records the number (fault batch AA)', async () => {
    const piece = await listedPiece();
    await sql(`UPDATE app.piece SET state = 'documented' WHERE display_id = $1`, [piece]);
    const before = (await pieceEvents(piece)).length;
    expect(await availability().handle(reserved(piece, reservation(), 1))).toBe('handled');
    expect(await mirror(piece)).toMatchObject({
      state: 'documented',
      reservation_ref: null,
      availability_event_seq: '1',
    });
    expect(await pieceEvents(piece)).toHaveLength(before);
  });

  it('ignores a piece it does not hold', async () => {
    expect(
      await availability().handle(reserved(toDisplayId('piece', newId('piece')), reservation(), 1)),
    ).toBe('handled');
  });
});

it('keeps the primary photograph empty for a video or document (DM-15 1.2)', async () => {
  const piece = await desk.createPiece(founder, newPiece());
  const photo = consumerOf('piece.primary_photo');
  const id = newId('asset');
  const video = AssetApproved.create({
    context: { actor: founder.actor, correlationId: founder.correlationId, isSynthetic: true },
    aggregateId: toDisplayId('asset', id),
    payload: {
      subject_id: parseDisplayId(piece.piece).id,
      subject_kind: 'piece',
      usage: 'piece_video',
      media_kind: 'video',
      profiles: ['720p', '480p', 'poster'],
      cdn_prefix: `pub/${id}/`,
    },
  });
  expect(await photo.handle({ ...video, recorded_at: video.occurred_at })).toBe('handled');
  const mislabeled = photoEvent('approved', piece.piece);
  expect(
    await photo.handle({
      ...mislabeled,
      payload: { ...mislabeled.payload, media_kind: 'document' },
    }),
  ).toBe('handled');
  expect((await desk.viewPiece(founder, piece.piece)).primaryAsset).toBeNull();
  const legacy = photoEvent('approved', piece.piece);
  expect(await photo.handle({ ...legacy, event_version: 1 })).toBe('handled');
  expect((await desk.viewPiece(founder, piece.piece)).primaryAsset).toEqual(legacy.aggregate_id);
});
