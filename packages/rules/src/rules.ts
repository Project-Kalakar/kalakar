import type { Tx } from '@kalakar/db';
import { isUuid } from '@kalakar/ids';

export type RuleErrorCode =
  'RULE.NONE_IN_FORCE' | 'RULE.AMBIGUOUS' | 'RULE.NOT_FOUND' | 'RULE.BAD_PIN';

export class RuleError extends Error {
  override readonly name = 'RuleError';
  constructor(
    readonly code: RuleErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

/** A transaction, or a pool for a read outside one. */
export type Queryable = Pick<Tx, 'query'>;

/** One approved version of a rule set. */
export interface RuleVersion {
  readonly ruleVersionId: string;
  readonly ruleSet: string;
  readonly versionNo: number;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
  /** The content, whose shape is the rule set's own: the reader checks what it uses. */
  readonly body: unknown;
}

/** What a row records about the version it was decided under. */
export interface RulePin {
  readonly ruleVersionId: string;
  readonly ruleSet: string;
  readonly versionNo: number;
}

/**
 * The version of a rule set in force at an instant, or an error if there is none.
 *
 * The instant is always given: the invoice date, the saga's start, the moment of agreement.
 * There is no default, because a read that defaults to the present cannot reproduce a past
 * answer (DM-00 §19).
 *
 * "In force" is any version that is not a draft and whose range holds the instant: the plan's
 * rule (§B5), and what DM-17's and DM-18's guards check. A version superseded since is still the
 * answer for an instant inside its range.
 */
export async function ruleInForce(db: Queryable, ruleSet: string, at: Date): Promise<RuleVersion> {
  const found = await ruleInForceOrNone(db, ruleSet, at);
  if (found === undefined) throw new RuleError('RULE.NONE_IN_FORCE', `${ruleSet} at ${iso(at)}`);
  return found;
}

/**
 * As `ruleInForce`, for a rule set whose absence is itself an answer (several ship with no
 * version, and the feature is off until one is approved).
 */
export async function ruleInForceOrNone(
  db: Queryable,
  ruleSet: string,
  at: Date,
): Promise<RuleVersion | undefined> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM app.rule_version
      WHERE rule_set = $1 AND status <> 'draft'
        AND effective_from <= $2 AND (effective_to IS NULL OR effective_to > $2)
      LIMIT 2`,
    [ruleSet, iso(at)],
  );
  // The schemas' exclusion constraint makes a second one impossible; a wrong answer would be
  // silent, so it is checked.
  if (rows.length > 1) throw new RuleError('RULE.AMBIGUOUS', `${ruleSet} at ${iso(at)}`);
  return rows[0] === undefined ? undefined : toVersion(rows[0]);
}

/** The exact version a row pinned, whatever has happened since. */
export async function ruleByPin(db: Queryable, pin: RulePin): Promise<RuleVersion> {
  if (!isUuid(pin.ruleVersionId)) throw new RuleError('RULE.BAD_PIN', pin.ruleSet);
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM app.rule_version
      WHERE rule_version_id = $1 AND rule_set = $2 AND version_no = $3 AND status <> 'draft'`,
    [pin.ruleVersionId, pin.ruleSet, pin.versionNo],
  );
  if (rows[0] === undefined) throw new RuleError('RULE.NOT_FOUND', formatPin(pin));
  return toVersion(rows[0]);
}

/** What to write on the row that is being decided. */
export function pinOf(version: RuleVersion): RulePin & { readonly text: string } {
  const { ruleVersionId, ruleSet, versionNo } = version;
  return { ruleVersionId, ruleSet, versionNo, text: formatPin(version) };
}

/** Reads the `<rule set>@<version>` form, for example `pricing.bands@2`. */
export function parsePin(text: string): { readonly ruleSet: string; readonly versionNo: number } {
  const match = /^([a-z0-9_]+(?:\.[a-z0-9_]+)+)@([1-9][0-9]{0,8})$/.exec(text);
  if (match?.[1] === undefined || match[2] === undefined)
    throw new RuleError('RULE.BAD_PIN', 'form');
  return { ruleSet: match[1], versionNo: Number(match[2]) };
}

const COLUMNS = 'rule_version_id, rule_set, version_no, effective_from, effective_to, body';

interface Row extends Record<string, unknown> {
  rule_version_id: string;
  rule_set: string;
  version_no: number;
  effective_from: Date;
  effective_to: Date | null;
  body: unknown;
}

function toVersion(row: Row): RuleVersion {
  return {
    ruleVersionId: row.rule_version_id,
    ruleSet: row.rule_set,
    versionNo: row.version_no,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    body: row.body,
  };
}

function formatPin(pin: Pick<RulePin, 'ruleSet' | 'versionNo'>): string {
  return `${pin.ruleSet}@${pin.versionNo.toString()}`;
}

function iso(at: Date): string {
  return at.toISOString();
}
