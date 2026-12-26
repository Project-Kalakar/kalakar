import { auditRecorded } from '@kalakar/audit';
import {
  templateProposal,
  templateScope,
  templateTicket,
  templateReceipt,
  type TemplateWritingContract,
  type TemplateTicket,
  type TemplateProposal,
  type StaffContract,
  type TemplateOption,
  type ApprovalRequest,
  type TemplatePreview,
} from '@kalakar/contracts';
import { newUuidV7 } from '@kalakar/ids';
import { MongoServerError, type ClientSession } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import { authorise, type AccessContract, type Caller } from '@kalakar/permissions';
import { NotificationError } from '../domain/errors.js';
import {
  collections,
  nowOf,
  SERVICE,
  type NotificationDeps,
  type TemplateDocument,
} from './store.js';
import { events, invalid, stale, previewWords } from './template-words.js';

interface Deps extends NotificationDeps {
  readonly staff: () => Pick<
    StaffContract,
    'consoleSession' | 'requestApproval' | 'ownApprovals' | 'pendingApprovals' | 'decideApproval'
  >;
  readonly access: () => AccessContract;
  readonly production: boolean;
}
type Scope = Pick<TemplateProposal, 'locale' | 'channel'>;
type Draft = Omit<
  TemplateDocument,
  'approved_by' | 'approved_at' | 'effective_from' | 'preview'
> & {
  rule_version: number;
  proposal_sha256: string;
  requested_at: Date;
  expires_at: Date;
};
interface Review {
  _id: string;
  request_id: string;
  proposal_sha256: string;
  rendered_sha256: string;
  authored_by: string;
  previewed_by: string;
  previewed_at: Date;
  expires_at: Date;
  is_synthetic: boolean;
}

const permission = 'notification.template.approve';
const denied = () => new NotificationError('NOTIFY.TEMPLATE_DENIED');
const duplicate = (e: unknown) => e instanceof MongoServerError && e.code === 11000;

export function templateWriting(deps: Deps): TemplateWritingContract {
  // One sample host. Snapshot transactions alone would allow two channels
  // to change together, each relying on a field the other just removed.
  let publishing = false;
  const { db } = deps.mongo;
  const { rule, template } = collections(db);
  const drafts = db.collection<Draft>('template_draft');
  const reviews = db.collection<Review>('template_review');

  async function allowed(caller: Caller) {
    const session = await deps.staff().consoleSession(caller);
    if (
      deps.production ||
      !session.isSynthetic ||
      session.userRef !== caller.actor ||
      caller.onBehalfOf !== null ||
      !session.permissions.includes(permission)
    )
      throw denied();
    // Before 1.3, an Atlas development login could implicitly create a collection
    // with no validator. Never write there. Reading published versions still works.
    const installed = await db
      .collection<{ _id: string; collection: string }>('invariant')
      .countDocuments({
        $or: [
          { _id: 'inv_draft_rule', collection: 'template_draft' },
          { _id: 'inv_review_matches_draft', collection: 'template_review' },
        ],
      });
    if (installed !== 2) throw new NotificationError('NOTIFY.TEMPLATE_UNAVAILABLE');
  }

  async function choices(
    { channel, locale }: Scope,
    session?: ClientSession,
  ): Promise<TemplateOption[]> {
    const options = session ? { session } : {};
    const now = nowOf(deps);
    const policy = await rule.findOne(
      { rule_set: 'notification.delivery' },
      { ...options, sort: { version: -1 } },
    );
    if (!policy?.is_synthetic || policy.effective_from > now) return [];
    const candidates = events.filter((event) => {
      const category = policy.categories.find(
        (c) => c.name === event.category && c.purpose === 'transactional',
      );
      if (!category) return false;
      if (channel === 'in_app') return true;
      // Match the actors actually resolved by consumers.ts, even when
      // other recipients in this category have a different channel.
      const { buyer, staff, corporate_contact: corporate, artisan } = category.chains;
      if (event.key === 'identity.mfa_enrolled')
        return [buyer, staff, corporate].some((chain) => chain?.includes(channel));
      if (event.key === 'batch.discrepancy') return staff?.includes(channel) ?? false;
      return artisan?.includes(channel) ?? false;
    });
    const versions = await template
      .aggregate<TemplateDocument>(
        [
          {
            $match: {
              locale,
              channel: { $in: [channel, 'in_app'] },
              template_key: { $in: candidates.map((e) => e.key) },
            },
          },
          { $sort: { version: -1 } },
          {
            $group: {
              _id: { key: '$template_key', channel: '$channel' },
              row: { $first: '$$ROOT' },
            },
          },
          { $replaceWith: '$row' },
        ],
        options,
      )
      .toArray();
    const available: TemplateOption[] = [];
    for (const e of candidates) {
      const related = versions.filter((v) => v.template_key === e.key);
      if (
        related.some((v) => !v.is_synthetic || v.category !== e.category || v.effective_from > now)
      )
        continue;
      const last = related.find((v) => v.channel === channel);
      const base = related.find((v) => v.channel === 'in_app');
      if (channel !== 'in_app' && (!base || base.is_withdrawn)) continue;
      const version = (last?.version ?? 0) + 1;
      if (version > 2147483647) continue;
      available.push({
        ...e,
        version,
        ruleVersion: policy.version,
        previous: last?.body ?? null,
        parameters:
          channel === 'in_app'
            ? e.parameters
            : e.parameters.filter((name) => base?.params?.includes(name)),
      });
    }
    return available;
  }

  async function checked(input: TemplateProposal, writer: string, session?: ClientSession) {
    const option = (await choices(input, session)).find((o) => o.key === input.key);
    if (!option) throw stale();
    const content = previewWords(input, option, writer);
    // A channel renders from the fields captured in the in-app version.
    // Withdraw the other channels first if a required field must go away.
    if (input.channel === 'in_app' && input.version > 1) {
      const others = await template
        .aggregate<TemplateDocument>(
          [
            {
              $match: { template_key: input.key, locale: input.locale, channel: { $ne: 'in_app' } },
            },
            { $sort: { version: -1 } },
            { $group: { _id: '$channel', row: { $first: '$$ROOT' } } },
            { $replaceWith: '$row' },
          ],
          session ? { session } : {},
        )
        .toArray();
      if (
        others.some(
          (v) =>
            !v.is_withdrawn &&
            (input.body === null || v.params?.some((name) => !content.parameters.includes(name))),
        )
      )
        throw new NotificationError('NOTIFY.TEMPLATE_DEPENDENCY');
    }
    return content;
  }

  async function authorTicket(caller: Caller, ticket: TemplateTicket) {
    return (await deps.staff().ownApprovals(caller)).find(
      (a) =>
        a.permission === permission &&
        a.requestedBy === caller.actor &&
        a.requestId === ticket.requestId &&
        a.subjectRef === ticket.subjectRef,
    );
  }

  async function load(
    ticket: TemplateTicket,
    entry: ApprovalRequest | undefined,
    session?: ClientSession,
  ) {
    if (
      entry?.permission !== permission ||
      entry.subjectRef !== ticket.subjectRef ||
      entry.requestId !== ticket.requestId
    )
      throw denied();
    const draft = await drafts.findOne({ _id: ticket.requestId }, session ? { session } : {});
    const now = nowOf(deps);
    if (
      !draft?.is_synthetic ||
      draft.authored_by !== entry.requestedBy ||
      draft.requested_at.getTime() !== entry.requestedAt.getTime() ||
      draft.requested_at > now ||
      draft.expires_at.getTime() !== entry.expiresAt.getTime() ||
      draft.expires_at <= now
    )
      throw stale();
    const parsed = templateProposal.safeParse({
      key: draft.template_key,
      channel: draft.channel,
      locale: draft.locale,
      version: draft.version,
      ruleVersion: draft.rule_version,
      body: draft.body ?? null,
    });
    if (!parsed.success) throw stale();
    const content = await checked(parsed.data, draft.authored_by, session);
    const { hash, ...view } = content;
    if (
      draft.proposal_sha256 !== hash ||
      view.subjectRef !== ticket.subjectRef ||
      draft.category !== view.category ||
      draft.is_withdrawn !== (view.body === null) ||
      JSON.stringify(draft.params ?? []) !== JSON.stringify(view.parameters)
    )
      throw stale();
    const preview: TemplatePreview = {
      ...view,
      requestId: draft._id,
      expiresAt: draft.expires_at.toISOString(),
    };
    return { draft, preview };
  }

  async function pending(caller: Caller, input: TemplateTicket) {
    const entry = (await deps.staff().pendingApprovals(caller)).find(
      (a) => a.requestId === input.requestId,
    );
    if (!entry || entry.requestedBy === caller.actor) throw denied();
    return load(input, entry);
  }

  async function reading(
    draft: Draft,
    preview: TemplatePreview,
    person: string,
    until: Date,
    session?: ClientSession,
  ) {
    const row = await reviews.findOne(
      { request_id: draft._id, previewed_by: person },
      session ? { session } : {},
    );
    if (
      !row?.is_synthetic ||
      row.authored_by !== draft.authored_by ||
      row.previewed_by === row.authored_by ||
      row.expires_at.getTime() !== draft.expires_at.getTime() ||
      until >= row.expires_at ||
      row.previewed_at < draft.requested_at ||
      row.previewed_at > until ||
      row.proposal_sha256 !== draft.proposal_sha256 ||
      row.rendered_sha256 !== preview.renderedSha256
    )
      throw stale();
    return row;
  }

  return {
    async options(caller, input) {
      await allowed(caller);
      const scope = templateScope.safeParse(input);
      if (!scope.success) throw invalid();
      return choices(scope.data);
    },
    async request(caller, input) {
      await allowed(caller);
      const parsed = templateProposal.safeParse(input);
      if (!parsed.success) throw invalid();
      const content = await checked(parsed.data, caller.actor);
      const { subjectRef } = content;
      const staff = deps.staff();
      const existing = (await staff.ownApprovals(caller)).find(
        (a) =>
          a.permission === permission &&
          a.subjectRef === subjectRef &&
          a.state === 'pending' &&
          a.requestedBy === caller.actor &&
          a.expiresAt > nowOf(deps),
      );
      const { requestId, expiresAt } =
        existing ??
        (await staff.requestApproval(caller, {
          permission,
          subjectRef,
          justification:
            content.body === null
              ? 'Withdraw a sample notification template'
              : 'Review a sample notification template',
        }));
      const ticket = { requestId, subjectRef };
      const entry = existing ?? (await authorTicket(caller, ticket));
      if (
        entry?.state !== 'pending' ||
        entry.expiresAt.getTime() !== expiresAt.getTime() ||
        entry.requestedAt > nowOf(deps) ||
        expiresAt <= nowOf(deps)
      )
        throw stale();
      try {
        await drafts.insertOne({
          _id: requestId,
          template_key: content.key,
          channel: content.channel,
          locale: content.locale,
          category: content.category,
          authored_by: caller.actor,
          rule_version: content.ruleVersion,
          version: content.version,
          proposal_sha256: content.hash,
          requested_at: entry.requestedAt,
          expires_at: expiresAt,
          is_withdrawn: content.body === null,
          is_synthetic: true,
          ...(content.body === null ? {} : { body: content.body, params: content.parameters }),
        });
      } catch (error) {
        if (!duplicate(error)) throw error;
        await load(ticket, entry);
      }
      return { requestId, expiresAt };
    },
    async preview(caller, input) {
      await allowed(caller);
      if (!templateTicket.safeParse(input).success) throw denied();
      const own = await authorTicket(caller, input);
      if (own) {
        if (own.state !== 'pending' && own.state !== 'approved') throw stale();
        return (await load(input, own)).preview;
      }
      const { draft, preview } = await pending(caller, input);
      const now = nowOf(deps);
      if (now >= draft.expires_at) throw stale();
      try {
        await reviews.insertOne({
          _id: newUuidV7(now),
          request_id: draft._id,
          authored_by: draft.authored_by,
          previewed_by: caller.actor,
          proposal_sha256: draft.proposal_sha256,
          rendered_sha256: preview.renderedSha256,
          previewed_at: now,
          expires_at: draft.expires_at,
          is_synthetic: true,
        });
      } catch (error) {
        if (!duplicate(error)) throw error;
        await reading(draft, preview, caller.actor, now);
      }
      return preview;
    },
    async approve(caller, input) {
      await allowed(caller);
      if (!templateReceipt.safeParse(input).success) throw denied();
      const { draft, preview } = await pending(caller, input);
      if (preview.renderedSha256 !== input.renderedSha256) throw stale();
      await reading(draft, preview, caller.actor, nowOf(deps));
      await deps.staff().decideApproval(caller, {
        requestId: input.requestId,
        decision: 'approved',
        reviewedTemplate: preview.subjectRef,
      });
    },
    async activate(caller, input) {
      await allowed(caller);
      if (!templateTicket.safeParse(input).success) throw denied();
      if (publishing) throw new NotificationError('NOTIFY.TEMPLATE_BUSY');
      publishing = true;
      try {
        const entry = await authorTicket(caller, input);
        const requestId = input.requestId;
        // A committed version uses the request UUID. A lost response can be
        // retried even after TTL removal, without consuming another approval.
        const published = async () =>
          !!(await template.findOne(
            { _id: requestId, authored_by: caller.actor, is_synthetic: true },
            { projection: { _id: 1 } },
          ));
        if (entry?.state === 'used' && (await published())) return;
        if (entry?.state !== 'approved') throw denied();
        await load(input, entry);
        const authority = await authorise(deps.access(), {
          caller,
          permission,
          dualControl: { requestId, subjectRef: input.subjectRef },
        });
        const proof = authority.elevation;
        if (
          proof.kind !== 'dual_control' ||
          proof.elevationId !== requestId ||
          proof.approvedBy === caller.actor ||
          proof.approvedAt === undefined ||
          !Number.isFinite(proof.approvedAt.getTime()) ||
          authority.context.actor !== caller.actor ||
          !authority.context.isSynthetic
        )
          throw denied();
        const decided = proof.approvedAt;
        try {
          await deps.mongo.transaction(async (session) => {
            const { draft, preview } = await load(input, entry, session);
            const review = await reading(draft, preview, proof.approvedBy, decided, session);
            const at = nowOf(deps);
            if (decided > at || at >= draft.expires_at) throw stale();
            const row: TemplateDocument = {
              _id: requestId,
              template_key: preview.key,
              category: preview.category,
              channel: preview.channel,
              locale: preview.locale,
              version: preview.version,
              effective_from: at,
              approved_at: at,
              approved_by: proof.approvedBy,
              authored_by: caller.actor,
              is_synthetic: true,
              is_withdrawn: draft.is_withdrawn,
              ...(preview.body === null
                ? {}
                : {
                    body: preview.body,
                    params: preview.parameters,
                    preview: {
                      previewed_by: review.previewed_by,
                      previewed_at: review.previewed_at,
                      rendered_sha256: review.rendered_sha256,
                    },
                  }),
            };
            await template.insertOne(row, { session });
            await writeMongoOutbox(
              db,
              session,
              'kalakar.platform.audit.v1',
              auditRecorded({
                ...authority,
                serviceId: SERVICE,
                entityType: 'template_version',
                entityId: requestId,
                action: row.is_withdrawn ? 'withdrawn' : 'activated',
                occurredAt: at,
                change: {
                  kind: 'create',
                  after: {
                    subject_id: preview.subjectRef,
                    approved_by_user_id: proof.approvedBy,
                    rule_version: preview.ruleVersion.toString(),
                  },
                },
              }),
              1,
            );
          });
        } catch (error) {
          if (!duplicate(error)) throw error;
          if (!(await published())) throw stale();
        }
      } finally {
        publishing = false;
      }
    },
  };
}
