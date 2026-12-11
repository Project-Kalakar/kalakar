import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ARTISAN_DESK,
  ContractRegistry,
  PIECE_DESK,
  STAFF,
  type ArtisanContract,
  type ArtisanView,
  type NewPiece,
  type PieceContract,
  type RunningModule,
  type StaffContract,
  verifyPath,
} from '@kalakar/contracts';
import { VerificationReferenceMinted, rfc3339 } from '@kalakar/events';
import { newId, newUuidV7, parseDisplayId, toDisplayId } from '@kalakar/ids';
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

let database: TestPostgres | undefined;
let running: RunningModule | undefined;
let desk: PieceContract;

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
    expect(lastAsked).toMatchObject({ permission: 'piece.edit', scope: { cluster } });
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
    const codes = await desk.tagCodes(founder);
    expect(codes).toEqual({ reasons: ['TAG.SYNTHETIC_REASON'], synthetic: true });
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
    expect(await desk.tagCodes(real)).toEqual({ reasons: [], synthetic: false });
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

/** A well-formed reference unique to a piece: its key's last eleven symbols and their check. */
function toReference(piece: string): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const body = piece.slice(-11);
  let value = 0n;
  for (const symbol of body) value = value * 32n + BigInt(alphabet.indexOf(symbol));
  const check = `${alphabet}*~$=U`.charAt(Number(value % 37n));
  return alphabet.includes(check) ? body + check : toReference(`${piece.slice(0, -1)}0`);
}
