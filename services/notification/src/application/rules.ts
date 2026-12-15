import { createHash } from 'node:crypto';
import type { ClientSession, Db } from '@kalakar/mongo';
import {
  collections,
  type Channel,
  type Locale,
  type RuleVersionDocument,
  type TemplateDocument,
} from './store.js';

/**
 * `notification.delivery` as it stood at `at` (DM-16 V31): the newest version approved by then. A
 * real person's message is never queued under a test's version: only one marked synthetic may use
 * one (decision 0084). With no version, nothing is queued at all (DM-16 §04, open item 1).
 */
export async function ruleAt(
  db: Db,
  at: Date,
  synthetic: boolean,
  session?: ClientSession,
): Promise<RuleVersionDocument | null> {
  return collections(db).rule.findOne(
    {
      rule_set: 'notification.delivery',
      effective_from: { $lte: at },
      ...(synthetic ? {} : { is_synthetic: false }),
    },
    { sort: { effective_from: -1, version: -1 }, ...(session === undefined ? {} : { session }) },
  );
}

/**
 * The words in force for a template, channel and locale at `at` (DM-16 §05): the newest version by
 * then, unless that version withdrew it. The same rule as `ruleAt` for a test's words.
 */
export async function templateAt(
  db: Db,
  key: string,
  channel: Channel | 'in_app',
  locale: Locale,
  at: Date,
  synthetic: boolean,
): Promise<(TemplateDocument & { body: string; params: string[] }) | null> {
  const found = await collections(db).template.findOne(
    {
      template_key: key,
      channel,
      locale,
      effective_from: { $lte: at },
      ...(synthetic ? {} : { is_synthetic: false }),
    },
    { sort: { effective_from: -1, version: -1 } },
  );
  if (found === null || found.is_withdrawn || found.body === undefined) return null;
  return { ...found, body: found.body, params: found.params ?? [] };
}

/** One exact version, as a notification pinned it. */
export async function templateVersion(
  db: Db,
  key: string,
  channel: Channel | 'in_app',
  locale: Locale,
  version: number,
): Promise<TemplateDocument | null> {
  return collections(db).template.findOne({ template_key: key, channel, locale, version });
}

const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,39})\}\}/g;

/**
 * Fills a template's placeholders with a notification's parameters. DM-16 §05 leaves the converse of
 * its validator to the renderer: a placeholder the parameters do not fill is refused, never sent
 * as it stands. Values go in as they are: an amount in paise reads in paise (DM-16 M12).
 */
export function render(
  body: string,
  params: readonly { readonly name: string; readonly value: string }[],
): string | null {
  const values = new Map(params.map((p) => [p.name, p.value]));
  // A placeholder nothing fills is left as it stands, and the braces left over refuse it: so does a
  // placeholder written in a form the pattern does not take, such as `{{ name }}`.
  const text = body.replace(PLACEHOLDER, (whole, name: string) => values.get(name) ?? whole);
  return /\{\{|\}\}/.test(text) ? null : text;
}

/** The SHA-256 of what was rendered, as a template's preview records it (DM-16 M22). */
export const renderedSha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');
