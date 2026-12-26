import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { contract } from './registry.js';

const key = z
  .string()
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/)
  .max(100);
const sequence = z.int().positive().max(2147483647);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const scope = {
  channel: z.enum(['in_app', 'email', 'whatsapp', 'sms']),
  locale: z.enum(['en_IN', 'hi_IN']),
};
const fields = { key, version: sequence, ruleVersion: sequence };
const words = z.string().min(1).max(4000);
export const templateScope = z.strictObject(scope);
export const templateOptions = z.array(
  z.strictObject({
    ...fields,
    category: z.string(),
    parameters: z.array(z.string()),
    previous: words.nullable(),
  }),
);
export const templateProposal = z.strictObject({
  ...scope,
  ...fields,
  // null requests withdrawal of an existing live version.
  body: words.nullable(),
});
export const templateTicket = z.strictObject({
  requestId: z.uuidv7(),
  subjectRef: z.string().regex(/^notification\.template\/[a-f0-9]{64}$/),
});
export const templateReceipt = templateTicket.extend({ renderedSha256: digest });
export const templatePreview = templateReceipt.extend({
  ...scope,
  ...fields,
  category: z.string(),
  author: z.string(),
  expiresAt: z.iso.datetime(),
  body: words.nullable(),
  parameters: z.array(z.string()),
  rendered: z.string(),
  emailSubject: z.string().nullable(),
  isSynthetic: z.boolean(),
});
export type TemplateProposal = z.infer<typeof templateProposal>;
export type TemplatePreview = z.infer<typeof templatePreview>;
export type TemplateOption = z.infer<typeof templateOptions>[number];
export type TemplateTicket = z.infer<typeof templateTicket>;
export interface TemplateWritingContract {
  readonly options: (
    caller: Caller,
    input: z.infer<typeof templateScope>,
  ) => Promise<TemplateOption[]>;
  readonly request: (
    caller: Caller,
    input: TemplateProposal,
  ) => Promise<{ requestId: string; expiresAt: Date }>;
  /** The writer can inspect their own request. A separate reviewer records a preview. */
  readonly preview: (caller: Caller, input: TemplateTicket) => Promise<TemplatePreview>;
  readonly approve: (caller: Caller, input: z.infer<typeof templateReceipt>) => Promise<void>;
  readonly activate: (caller: Caller, input: TemplateTicket) => Promise<void>;
}
export const TEMPLATE_WRITING = contract<TemplateWritingContract>('notification.templateWriting');
