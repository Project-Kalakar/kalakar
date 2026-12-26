import { createHash } from 'node:crypto';
import { auditRecorded } from '@kalakar/audit';
import type { FirstDeliveryContract, StaffContract } from '@kalakar/contracts';
import { isUuidV7, newUuidV7 } from '@kalakar/ids';
import { MongoServerError } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import { authorise, type AccessContract, type Caller } from '@kalakar/permissions';
import { NotificationError } from '../domain/errors.js';
import { presentRule } from './register.js';
import {
  collections,
  nowOf,
  SERVICE,
  type NotificationDeps,
  type RuleVersionDocument,
} from './store.js';

interface SetupDeps extends NotificationDeps {
  readonly staff: () => Pick<StaffContract, 'consoleSession' | 'requestApproval'>;
  readonly access: () => AccessContract;
  readonly production: boolean;
}

const permission = 'notification.rules.approve';
type Proposal = Pick<
  RuleVersionDocument,
  'rule_set' | 'version' | 'categories' | 'quiet_hours' | 'is_synthetic'
>;

// docs/proposals/notification-delivery-v1-draft.md, 0102. Both optional choices
// are made explicitly by the writer and are part of the subject the second person sees.
function proposal(sample: boolean, quiet: boolean, weekly: boolean): Proposal {
  return {
    rule_set: 'notification.delivery',
    version: 1,
    is_synthetic: sample,
    ...(quiet ? { quiet_hours: { start_minute: 21 * 60, end_minute: 8 * 60 } } : {}),
    categories: [
      {
        name: 'order_updates',
        purpose: 'transactional',
        is_urgent: false,
        allows_opt_out: false,
        chains: { buyer: ['email'], artisan: ['whatsapp', 'sms'], corporate_contact: ['email'] },
      },
      {
        name: 'piece_sold',
        purpose: 'transactional',
        is_urgent: false,
        allows_opt_out: false,
        chains: { artisan: ['whatsapp', 'sms'] },
      },
      {
        name: 'payouts',
        purpose: 'transactional',
        is_urgent: false,
        allows_opt_out: false,
        chains: { artisan: ['whatsapp', 'sms'] },
      },
      {
        name: 'account_security',
        purpose: 'transactional',
        is_urgent: true,
        allows_opt_out: false,
        chains: {
          buyer: ['email'],
          artisan: ['sms'],
          staff: ['email'],
          corporate_contact: ['email'],
        },
      },
      {
        name: 'care_and_followup',
        purpose: 'lifecycle',
        is_urgent: false,
        allows_opt_out: true,
        chains: { buyer: ['email'], corporate_contact: ['email'] },
      },
      {
        name: 'new_pieces',
        purpose: 'marketing',
        is_urgent: false,
        allows_opt_out: true,
        chains: { buyer: ['email'] },
        ...(weekly ? { throttle_window_seconds: 7 * 24 * 60 * 60 } : {}),
      },
    ],
  };
}

function proposals(sample: boolean) {
  return [false, true].flatMap((quiet) =>
    [false, true].map((weekly) => {
      const body = proposal(sample, quiet, weekly);
      const subjectRef =
        'notification.delivery/v1/' +
        createHash('sha256').update(JSON.stringify(body), 'utf8').digest('hex');
      return { body, subjectRef };
    }),
  );
}

const changed = () => new NotificationError('NOTIFY.RULE_CHANGED');
const denied = () => new NotificationError('NOTIFY.RULE_DENIED');

export function firstRule(deps: SetupDeps): FirstDeliveryContract {
  const { rule } = collections(deps.mongo.db);
  async function available(caller: Caller) {
    const session = await deps.staff().consoleSession(caller);
    if (
      !session.permissions.includes(permission) ||
      // The reviewed draft names email alone for buyers. Keep it on the
      // sample stack until the founders settle the paid SMS fallback.
      deps.production ||
      !session.isSynthetic ||
      caller.onBehalfOf !== null
    )
      throw denied();
    // Any version, including a future or test version, already occupies this sequence.
    if (await rule.findOne({ rule_set: 'notification.delivery' }, { projection: { _id: 1 } }))
      return [];
    return proposals(session.isSynthetic);
  }
  async function exact(caller: Caller, subjectRef: string) {
    const match = (await available(caller)).find((item) => item.subjectRef === subjectRef);
    if (!match) throw changed();
    return match.body;
  }
  return {
    async choices(caller) {
      return (await available(caller)).map(({ body, subjectRef }) => ({
        subjectRef,
        isSynthetic: body.is_synthetic,
        ...presentRule(body),
      }));
    },
    async request(caller, { subjectRef, justification }) {
      await exact(caller, subjectRef);
      return deps.staff().requestApproval(caller, { permission, subjectRef, justification });
    },
    async activate(caller, { approvalId, subjectRef }) {
      if (!isUuidV7(approvalId)) throw denied();
      const body = await exact(caller, subjectRef);
      const authority = await authorise(deps.access(), {
        caller,
        permission,
        dualControl: { requestId: approvalId, subjectRef },
      });
      const proof = authority.elevation;
      if (
        proof.kind !== 'dual_control' ||
        proof.elevationId !== approvalId ||
        proof.approvedBy === caller.actor ||
        authority.context.actor !== caller.actor ||
        authority.context.isSynthetic !== body.is_synthetic
      )
        throw denied();
      const at = nowOf(deps);
      const row: RuleVersionDocument = {
        ...body,
        _id: newUuidV7(at),
        requested_by: caller.actor,
        approved_by: proof.approvedBy,
        approved_at: at,
        effective_from: at,
      };
      // Identity spends the ticket once. The unique version index arbitrates concurrent
      // attempts. The policy and audit commit together or both roll back.
      try {
        await deps.mongo.transaction(async (session) => {
          await rule.insertOne(row, { session });
          await writeMongoOutbox(
            deps.mongo.db,
            session,
            'kalakar.platform.audit.v1',
            auditRecorded({
              ...authority,
              serviceId: SERVICE,
              entityType: 'delivery_rule_version',
              entityId: 'notification.delivery@1',
              action: 'activated',
              occurredAt: at,
              change: {
                kind: 'create',
                after: {
                  rule_version: '1',
                  subject_id: subjectRef,
                  approved_by_user_id: proof.approvedBy,
                },
              },
            }),
            1,
          );
        });
      } catch (error) {
        if (
          error instanceof MongoServerError &&
          error.code === 11000 &&
          (await rule.findOne(
            { rule_set: 'notification.delivery', version: 1 },
            { projection: { _id: 1 } },
          ))
        )
          throw changed();
        throw error;
      }
    },
  };
}
