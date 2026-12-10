import { createHash } from 'node:crypto';
import { HOLD_RULES, type HoldRule } from '@kalakar/contracts';

/**
 * `hold.rules` v1 (decision 0041): DM-06 §09's four rules in their order of precedence, and no figure.
 * Whether one applies is a person's decision, recorded in the same columns a later version with
 * figures will use (DM-06 §15).
 */
export const HOLD_RULES_V1 = {
  version: 1,
  body: {
    precedence: [...HOLD_RULES],
    decided_by: 'person',
    figures: null,
    source: 'DM-06 §09; decision 0041',
  },
} as const;

export const HOLD_RULES_SET = 'hold.rules';

export function bodyHash(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

/** What a request for approval names: the set, the version and exactly that body. */
export function holdRulesSubject(version: number, body: unknown): string {
  return `${HOLD_RULES_SET}@${String(version)}:${bodyHash(body)}`;
}

/** The first of the ticked rules by the version's precedence, or null when none was ticked. */
export function firstByPrecedence(
  precedence: readonly string[],
  ticked: readonly HoldRule[],
): HoldRule | null {
  return (
    (precedence.find((rule) => ticked.includes(rule as HoldRule)) as HoldRule | undefined) ?? null
  );
}
