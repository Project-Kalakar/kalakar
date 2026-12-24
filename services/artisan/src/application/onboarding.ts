import { writeAudit } from '@kalakar/audit';
import type { Applicant, ArtisanContract, FieldApplicant } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { ArtisanVerified } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Authority, type Caller, type Permission } from '@kalakar/permissions';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

interface ApplicantRow {
  applicant_id: string;
  claimed_cluster_id: string | null;
  claimed_craft_ref: string | null;
  source: 'field_intake' | 'self_registration';
  state: Applicant['state'];
  state_reason_code: string | null;
  registered_at: Date;
  visited_at: Date | null;
  visited_by: string | null;
  decided_by: string | null;
  artisan_id: string | null;
  phone_token: string;
  full_name_token: string;
  phone_bidx_v1: Buffer;
  is_synthetic: boolean;
}

const applicantColumns = `applicant_id, claimed_cluster_id, claimed_craft_ref, source, state,
  state_reason_code, registered_at, visited_at, visited_by, decided_by, artisan_id,
  phone_token, full_name_token, phone_bidx_v1, is_synthetic`;
const OLDEST_VISIT_MS = 30 * 86_400_000; // decision 0033
const isoReason = /^[A-Z]+\.[A-Z_]+$/;
const ref = (id: string): string => toDisplayId('artisan', id as Id<'artisan'>);

export function fieldOnboarding(
  deps: ArtisanDeps,
): Pick<
  ArtisanContract,
  'captureFieldApplicant' | 'listApplicants' | 'approveApplicant' | 'rejectApplicant'
> {
  const { pool, access } = deps;
  const takeTurns = turns();
  return {
    captureFieldApplicant: (caller, input) => capture(deps, takeTurns, caller, input),
    async listApplicants(caller, clusterId) {
      if (!isUuidV7(clusterId)) throw new ArtisanError('ARTISAN.BAD_CLUSTER');
      const authority = await authorise(access(), {
        caller,
        permission: 'artisan.view',
        scope: { cluster: clusterId },
      });
      // A test account and a real person never see each other's applicants (as for makers).
      const { rows } = await pool.query<ApplicantRow>(
        `SELECT ${applicantColumns} FROM app.applicant
           WHERE claimed_cluster_id = $1 AND state IN ('received','queued','visited')
             AND is_synthetic = $2
           ORDER BY registered_at, applicant_id`,
        [clusterId, authority.context.isSynthetic],
      );
      return rows.map((row) => ({
        ...toApplicant(row),
        visitedByCaller:
          row.visited_by !== null &&
          toDisplayId('user', row.visited_by as Id<'user'>) === authority.context.actor,
      }));
    },
    async approveApplicant(caller, { applicantId, village }) {
      const name = village.trim();
      if (name.length === 0 || name.length > 150) throw new ArtisanError('ARTISAN.BAD_VILLAGE');
      const { authority, actor } = await applicantAuthority(
        deps,
        caller,
        applicantId,
        'artisan.verify',
      );
      return transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
        approve(tx, applicantId, name, authority, actor),
      );
    },
    async rejectApplicant(caller, { applicantId, reasonCode }) {
      if (!isoReason.test(reasonCode)) throw new ArtisanError('ARTISAN.BAD_REASON');
      const { authority, actor } = await applicantAuthority(
        deps,
        caller,
        applicantId,
        'artisan.reject',
      );
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await requireApplicant(tx, applicantId, true);
        if (row.visited_by === actor) throw new ArtisanError('ARTISAN.SAME_PERSON');
        if (
          row.state === 'rejected' &&
          row.decided_by === actor &&
          row.state_reason_code === reasonCode
        )
          return;
        if (row.state !== 'visited') throw new ArtisanError('ARTISAN.WRONG_STATE');
        await tx.query(
          `UPDATE app.applicant SET state = 'rejected', state_reason_code = $2,
                                   decided_at = $3, decided_by = $4 WHERE applicant_id = $1`,
          [applicantId, reasonCode, new Date(), actor],
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'applicant',
          entityId: applicantId,
          action: 'rejected',
          change: {
            kind: 'update',
            before: { state: row.state, reason_code: row.state_reason_code },
            after: { state: 'rejected', reason_code: reasonCode },
          },
        });
      });
    },
  };
}

async function capture(
  deps: ArtisanDeps,
  takeTurns: Turns,
  caller: Caller,
  input: FieldApplicant,
): Promise<Applicant> {
  const { applicantId, clusterId, craft, phone, fullName, visitedAt, workObserved } = input;
  if (!isUuidV7(applicantId) || !isUuidV7(clusterId) || !isDisplayId('craft', craft)) {
    throw new ArtisanError('ARTISAN.BAD_APPLICATION');
  }
  const age = Date.now() - visitedAt.getTime();
  if (!workObserved || !(age >= 0)) throw new ArtisanError('ARTISAN.BAD_VISIT');
  const craftId = fromDisplayId('craft', craft);
  const { pool, vault } = deps;
  const authority = await authorise(deps.access(), {
    caller,
    permission: 'artisan.create',
    scope: { cluster: clusterId, craft: craftId },
  });
  if (!isDisplayId('user', authority.context.actor))
    throw new ArtisanError('ARTISAN.BAD_APPLICATION');
  const visitor = fromDisplayId('user', authority.context.actor);
  const bidx = await vault.blindIndex('phone', phone);
  const find = async (): Promise<ApplicantRow | undefined> => {
    const { rows } = await pool.query<ApplicantRow>(
      `SELECT ${applicantColumns} FROM app.applicant
          WHERE applicant_id = $1 OR (
            phone_bidx_v1 = $2 AND state IN ('received','queued','visited')
          )
          ORDER BY (applicant_id = $1) DESC LIMIT 1`,
      [applicantId, bidx],
    );
    return rows[0];
  };
  const resume = (row: ApplicantRow): Applicant => {
    if (
      !row.phone_bidx_v1.equals(bidx) ||
      row.source !== 'field_intake' ||
      row.claimed_cluster_id !== clusterId ||
      row.claimed_craft_ref !== craftId ||
      // The same form again is the same visit. Another form about this person joins the first.
      (row.applicant_id === applicantId && row.visited_at?.getTime() !== visitedAt.getTime()) ||
      row.is_synthetic !== authority.context.isSynthetic
    ) {
      throw new ArtisanError('ARTISAN.APPLICATION_CONFLICT');
    }
    return toApplicant(row);
  };
  const keep = async (): Promise<Applicant> => {
    const existing = await find();
    if (existing !== undefined) return resume(existing);
    if (age > OLDEST_VISIT_MS) throw new ArtisanError('ARTISAN.BAD_VISIT');
    const { rows: cluster } = await pool.query(
      `SELECT 1 FROM app.cluster WHERE cluster_id = $1 AND status = 'active'`,
      [clusterId],
    );
    if (cluster.length === 0) throw new ArtisanError('ARTISAN.CLUSTER_NOT_ACTIVE');
    const { rows: verified } = await pool.query(
      'SELECT 1 FROM app.artisan WHERE phone_bidx_v1 = $1',
      [bidx],
    );
    if (verified.length > 0) throw new ArtisanError('ARTISAN.APPLICATION_CONFLICT');

    const subject = { type: 'artisan', ref: applicantId } as const;
    const mobile = await vault.tokenise({ subject, authority, tokenClass: 'phone', value: phone });
    if (mobile.bidx?.equals(bidx) !== true) throw new ArtisanError('ARTISAN.PHONE_INDEX_CHANGED');
    const name = await vault.tokenise({
      subject,
      authority,
      tokenClass: 'full_name',
      value: fullName,
    });
    const now = new Date();
    const inserted = await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await lockPhone(tx, bidx);
      const { rows } = await tx.query<ApplicantRow>(
        `INSERT INTO app.applicant
         (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_craft_ref,
          claimed_cluster_id, source, registered_at, is_synthetic, state, visited_at, visited_by)
       SELECT $1, $2, $3, $4, $5, cluster_id, 'field_intake', $7, $8, 'visited', $9, $10
         FROM app.cluster
        WHERE cluster_id = $6 AND status = 'active'
          AND NOT EXISTS (SELECT 1 FROM app.artisan WHERE phone_bidx_v1 = $3)
       ON CONFLICT DO NOTHING RETURNING ${applicantColumns}`,
        [
          applicantId,
          mobile.token,
          bidx,
          name.token,
          craftId,
          clusterId,
          now,
          authority.context.isSynthetic,
          visitedAt,
          visitor,
        ],
      );
      const [row] = rows;
      if (row === undefined) return;
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'applicant',
        entityId: applicantId,
        action: 'captured',
        change: {
          kind: 'create',
          after: { state: 'visited', source: 'field_intake', visited_at: visitedAt.toISOString() },
        },
      });
      return row;
    });
    if (inserted !== undefined) return toApplicant(inserted);
    const raced = await find();
    if (raced?.applicant_id !== applicantId) {
      // The vault now holds this person under an ID that no application has. Only this says so.
      await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
        writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'applicant',
          entityId: applicantId,
          action: 'not_kept',
          change: { kind: 'command' },
        }),
      );
    }
    if (raced !== undefined) return resume(raced);
    throw new ArtisanError('ARTISAN.APPLICATION_CONFLICT');
  };
  return takeTurns(bidx.toString('hex'), keep);
}

type Turns = <T>(key: string, work: () => Promise<T>) => Promise<T>;

/**
 * One piece of work per key at a time, in this process. The vault is asked before anything is
 * written, and no lock may be held across that call, so two captures of one phone take turns here
 * and the second finds the first's row before it issues anything of its own.
 */
function turns(): Turns {
  const last = new Map<string, Promise<unknown>>();
  return async (key, work) => {
    const mine = (last.get(key) ?? Promise.resolve()).then(work);
    const done = mine.catch(() => undefined);
    last.set(key, done);
    try {
      return await mine;
    } finally {
      if (last.get(key) === done) last.delete(key);
    }
  };
}

async function approve(
  tx: Tx,
  applicantId: string,
  village: string,
  authority: Authority,
  actor: string,
): Promise<string> {
  const candidate = await requireApplicant(tx, applicantId);
  await lockPhone(tx, candidate.phone_bidx_v1);
  const row = await requireApplicant(tx, applicantId, true);
  if (row.visited_by === actor) throw new ArtisanError('ARTISAN.SAME_PERSON');
  if (row.state === 'approved' && row.artisan_id !== null) return ref(row.artisan_id);
  if (
    row.source !== 'field_intake' ||
    row.state !== 'visited' ||
    row.visited_by === null ||
    row.visited_at === null ||
    row.claimed_cluster_id === null ||
    row.claimed_craft_ref === null
  ) {
    throw new ArtisanError('ARTISAN.VISIT_REQUIRED');
  }
  const now = new Date();
  const artisan = ref(applicantId);
  const { rows } = await tx.query<{ user_ref: string | null }>(
    `INSERT INTO app.artisan
       (artisan_id, display_id, cluster_id, full_name_token, phone_token, phone_bidx_v1, village_name,
        verified_at, verified_by, intake_by, applicant_id, is_synthetic)
     SELECT $1, $2, cluster_id, $4, $5, $6, $7, $8, $9, $10, $1, $11
       FROM app.cluster WHERE cluster_id = $3 AND status = 'active' RETURNING user_ref`,
    [
      applicantId,
      artisan,
      row.claimed_cluster_id,
      row.full_name_token,
      row.phone_token,
      row.phone_bidx_v1,
      village,
      now,
      actor,
      row.visited_by,
      row.is_synthetic,
    ],
  );
  if (rows.length === 0) throw new ArtisanError('ARTISAN.CLUSTER_NOT_ACTIVE');
  await tx.query(
    `INSERT INTO app.artisan_craft (artisan_craft_id, artisan_id, craft_ref, is_primary)
     VALUES ($1, $2, $3, true)`,
    [newUuidV7(now), applicantId, row.claimed_craft_ref],
  );
  await tx.query(
    `UPDATE app.applicant SET state = 'approved', artisan_id = $1,
                              decided_at = $2, decided_by = $3 WHERE applicant_id = $1`,
    [applicantId, now, actor],
  );
  await writeOutbox(
    tx,
    FORM,
    ArtisanVerified.topic,
    ArtisanVerified.create({
      aggregateId: artisan,
      context: authority.context,
      occurredAt: now,
      payload: {
        artisan_ref: artisan,
        user_ref: rows[0]?.user_ref ?? null,
        cluster_ref: row.claimed_cluster_id,
        primary_craft: toDisplayId('craft', row.claimed_craft_ref as Id<'craft'>),
      },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'applicant',
    entityId: applicantId,
    action: 'approved',
    change: {
      kind: 'update',
      before: { state: row.state, artisan_id: null },
      after: { state: 'approved', artisan_id: artisan },
    },
  });
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'artisan',
    entityId: artisan,
    action: 'verified',
    change: {
      kind: 'create',
      after: {
        status: 'active',
        intake_user_id: toDisplayId('user', row.visited_by as Id<'user'>),
      },
    },
  });
  return artisan;
}

/** Serialises capture and promotion of the same phone using the Artisan database alone. */
async function lockPhone(tx: Tx, bidx: Buffer): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended(encode($1::bytea, 'hex'), 0))", [
    bidx,
  ]);
}

async function applicantAuthority(
  deps: ArtisanDeps,
  caller: Caller,
  id: string,
  permission: Permission,
): Promise<{ authority: Authority; actor: string }> {
  if (!isUuidV7(id)) throw new ArtisanError('ARTISAN.BAD_APPLICATION');
  const row = await requireApplicant(deps.pool, id);
  const authority = await authorise(deps.access(), {
    caller,
    permission,
    scope: {
      ...(row.claimed_cluster_id === null ? {} : { cluster: row.claimed_cluster_id }),
      ...(row.claimed_craft_ref === null ? {} : { craft: row.claimed_craft_ref }),
    },
  });
  if (
    row.is_synthetic !== authority.context.isSynthetic ||
    !isDisplayId('user', authority.context.actor)
  ) {
    throw new ArtisanError('ARTISAN.UNKNOWN_APPLICATION');
  }
  return { authority, actor: fromDisplayId('user', authority.context.actor) };
}

async function requireApplicant(
  database: Pick<Tx, 'query'>,
  id: string,
  lock = false,
): Promise<ApplicantRow> {
  const { rows } = await database.query<ApplicantRow>(
    `SELECT ${applicantColumns} FROM app.applicant WHERE applicant_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  if (rows[0] === undefined) throw new ArtisanError('ARTISAN.UNKNOWN_APPLICATION');
  return rows[0];
}

function toApplicant(row: ApplicantRow): Applicant {
  return {
    applicantId: row.applicant_id,
    clusterId: row.claimed_cluster_id,
    craft:
      row.claimed_craft_ref === null
        ? null
        : toDisplayId('craft', row.claimed_craft_ref as Id<'craft'>),
    state: row.state,
    registeredAt: row.registered_at,
    visitedAt: row.visited_at,
  };
}
