import { createHash } from 'node:crypto';
import { FRAGILITIES, type ChecklistBody, type PackingSpecBody } from '@kalakar/contracts';
import { z } from 'zod';
import { HubError } from './errors.js';

export const PACKING_SPEC = 'packing.spec';

/**
 * A craft's own rule set (DM-09 §04): the craft's ID is inside the name, so a split craft gets a new
 * set and the retired one is superseded, never edited.
 */
export const checklistSet = (craft: string): string => `qc.checklist.${craft.toLowerCase()}`;

const label = z.string().trim().min(1).max(200);
const checklist = z.strictObject({
  items: z
    .array(z.strictObject({ item: z.string().regex(/^[a-z0-9_.]{2,64}$/), label }))
    .min(1)
    .max(60)
    .refine((all) => new Set(all.map(({ item }) => item)).size === all.length),
  findings: z
    .array(
      z.strictObject({
        code: z.string().regex(/^QC\.[A-Z][A-Z_]{1,60}$/),
        severity: z.enum(['minor', 'major']),
        label,
        everyCraft: z.boolean(),
      }),
    )
    .min(1)
    .max(60)
    .refine((all) => new Set(all.map(({ code }) => code)).size === all.length),
});
const layer = z.strictObject({
  layers: z.int().min(1).max(20),
  cornerBlocks: z.boolean(),
  voidFill: z.boolean(),
});
const packing = z.strictObject(
  Object.fromEntries(FRAGILITIES.map((one) => [one, layer])) as Record<
    (typeof FRAGILITIES)[number],
    typeof layer
  >,
);

/** A standard as it is stored and judged by, with its fields always in one order. */
export function checklistOf(body: unknown): ChecklistBody {
  const read = checklist.safeParse(body);
  if (!read.success) throw new HubError('HUB.BAD_STANDARD');
  return {
    items: read.data.items.map(({ item, label: words }) => ({ item, label: words })),
    findings: read.data.findings.map(({ code, severity, label: words, everyCraft }) => ({
      code,
      severity,
      label: words,
      everyCraft,
    })),
  };
}

export function packingOf(body: unknown): PackingSpecBody {
  const read = packing.safeParse(body);
  if (!read.success) throw new HubError('HUB.BAD_STANDARD');
  const one = (fragility: (typeof FRAGILITIES)[number]) => {
    const { layers, cornerBlocks, voidFill } = read.data[fragility];
    return { layers, cornerBlocks, voidFill };
  };
  return {
    robust: one('robust'),
    moderate: one('moderate'),
    fragile: one('fragile'),
    very_fragile: one('very_fragile'),
  };
}

export const standardOf = (ruleSet: string, body: unknown): ChecklistBody | PackingSpecBody =>
  ruleSet === PACKING_SPEC ? packingOf(body) : checklistOf(body);

/** What an approval is asked for: the set, the version and exactly this text. */
export function standardSubject(ruleSet: string, version: number, body: unknown): string {
  const exact = JSON.stringify(standardOf(ruleSet, body));
  return `${ruleSet}@${String(version)}:${createHash('sha256').update(exact).digest('hex')}`;
}
