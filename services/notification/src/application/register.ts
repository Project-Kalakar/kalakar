import type { NotificationRegisterContract, StaffContract } from '@kalakar/contracts';
import type { Caller } from '@kalakar/permissions';
import { NotificationError } from '../domain/errors.js';
import { render } from './rules.js';
import {
  collections,
  nowOf,
  type NotificationDeps,
  type RuleVersionDocument,
  type TemplateDocument,
} from './store.js';

interface RegisterDeps extends NotificationDeps {
  readonly staff: () => Pick<StaffContract, 'consoleSession'>;
  readonly production: boolean;
}

const PAGE = 20;

function publication(row: TemplateDocument | RuleVersionDocument) {
  return {
    version: row.version,
    effectiveFrom: row.effective_from.toISOString(),
    isSynthetic: row.is_synthetic,
  };
}

export function presentRule(row: Pick<RuleVersionDocument, 'quiet_hours' | 'categories'>) {
  return {
    quietHours:
      row.quiet_hours === undefined
        ? null
        : { start: row.quiet_hours.start_minute, end: row.quiet_hours.end_minute },
    categories: row.categories.map((category) => ({
      name: category.name,
      purpose: category.purpose,
      urgent: category.is_urgent,
      allowsOptOut: category.allows_opt_out,
      throttleSeconds: category.throttle_window_seconds ?? null,
      chains: {
        buyer: category.chains.buyer ?? [],
        artisan: category.chains.artisan ?? [],
        staff: category.chains.staff ?? [],
        corporateContact: category.chains.corporate_contact ?? [],
      },
    })),
  };
}
function words(row: TemplateDocument) {
  if (row.is_withdrawn) return null;
  // The live validator requires both. Never display incomplete evidence as a withdrawal.
  if (row.body === undefined || row.params === undefined)
    throw new NotificationError('NOTIFY.REFUSED');
  const sample = render(
    row.body,
    row.params.map((name) => ({ name, value: '⟦' + name + '⟧' })),
  );
  return { body: row.body, parameters: row.params, sample };
}

/** One permission per register. Identity excludes scoped and expired grants.
 * A preview is local to this read. The stored approval preview is never altered.
 */
export function register(deps: RegisterDeps): NotificationRegisterContract {
  async function visible(
    caller: Caller,
    permission: 'notification.template.approve' | 'notification.rules.approve',
  ) {
    const session = await deps.staff().consoleSession(caller);
    if (!session.permissions.includes(permission))
      throw new NotificationError('NOTIFY.REGISTER_DENIED');
    return {
      effective_from: { $lte: nowOf(deps) },
      ...(session.isSynthetic && !deps.production ? {} : { is_synthetic: false }),
    };
  }
  return {
    async templates(caller, { channel, locale, after }) {
      const scope = {
        ...(await visible(caller, 'notification.template.approve')),
        channel,
        locale,
      };
      const { template } = collections(deps.mongo.db);
      const mark =
        after === undefined
          ? undefined
          : await template.findOne({ ...scope, template_key: after.key, version: after.version });
      if (mark === null) throw new NotificationError('NOTIFY.REGISTER_CURSOR');
      // The unique index is per key, channel, locale and instant. Keep each history
      // together. The first row after a page break may continue the preceding key.
      const rows = await template
        .find({
          ...scope,
          ...(mark === undefined
            ? {}
            : {
                $or: [
                  { template_key: { $gt: mark.template_key } },
                  { template_key: mark.template_key, effective_from: { $lt: mark.effective_from } },
                ],
              }),
        })
        .sort({ template_key: 1, effective_from: -1 })
        .limit(PAGE + 1)
        .toArray();
      const items = rows.slice(0, PAGE).map((row, i) => ({
        ...publication(row),
        key: row.template_key,
        category: row.category,
        latest: row.template_key !== (i === 0 ? mark : rows[i - 1])?.template_key,
        text: words(row),
      }));
      const last = items.at(-1);
      return {
        items,
        next:
          rows.length > PAGE && last !== undefined
            ? { key: last.key, version: last.version }
            : null,
      };
    },
    async rules(caller, { before }) {
      const scope = {
        ...(await visible(caller, 'notification.rules.approve')),
        rule_set: 'notification.delivery' as const,
      };
      const { rule } = collections(deps.mongo.db);
      const mark =
        before === undefined ? undefined : await rule.findOne({ ...scope, version: before });
      if (mark === null) throw new NotificationError('NOTIFY.REGISTER_CURSOR');
      const rows = await rule
        .find({
          ...scope,
          ...(mark === undefined ? {} : { effective_from: { $lt: mark.effective_from } }),
        })
        .sort({ effective_from: -1 })
        .limit(PAGE + 1)
        .toArray();
      const items = rows.slice(0, PAGE).map((row) => ({
        ...publication(row),
        ...presentRule(row),
      }));
      return { items, next: rows.length > PAGE ? (items.at(-1)?.version ?? null) : null };
    },
  };
}
