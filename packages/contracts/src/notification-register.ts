import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { contract } from './registry.js';

const key = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
const version = z.int().positive();
const channels = z.array(z.enum(['whatsapp', 'sms', 'email']));
const minute = z.int().min(0).max(1439);
const cursor = z.strictObject({ key, version });
const approved = {
  version,
  effectiveFrom: z.iso.datetime(),
  isSynthetic: z.boolean(),
};
export const templateLookup = z.strictObject({
  channel: z.enum(['whatsapp', 'sms', 'email', 'in_app']),
  locale: z.enum(['en_IN', 'hi_IN']),
  after: cursor.optional(),
});
export const templateRegister = z.strictObject({
  items: z.array(
    z.strictObject({
      ...approved,
      key,
      category: z.string(),
      latest: z.boolean(),
      // A bare withdrawal has no words. A failed sample render is a different state.
      text: z
        .strictObject({
          body: z.string(),
          parameters: z.array(z.string()),
          sample: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
  next: cursor.nullable(),
});
export const ruleLookup = z.strictObject({ before: version.optional() });
const body = {
  quietHours: z.strictObject({ start: minute, end: minute }).nullable(),
  categories: z.array(
    z.strictObject({
      name: z.string(),
      purpose: z.enum(['transactional', 'lifecycle', 'marketing']),
      urgent: z.boolean(),
      allowsOptOut: z.boolean(),
      throttleSeconds: z.int().positive().nullable(),
      chains: z.strictObject({
        buyer: channels,
        artisan: channels,
        staff: channels,
        corporateContact: channels,
      }),
    }),
  ),
};
export const ruleRegister = z.strictObject({
  items: z.array(z.strictObject({ ...approved, ...body })),
  next: version.nullable(),
});

/** DM-16 §04–05. Published versions only. Neither operation requests or consumes approval. */
export interface NotificationRegisterContract {
  readonly templates: (
    caller: Caller,
    input: z.infer<typeof templateLookup>,
  ) => Promise<z.infer<typeof templateRegister>>;
  readonly rules: (
    caller: Caller,
    input: z.infer<typeof ruleLookup>,
  ) => Promise<z.infer<typeof ruleRegister>>;
}
export const NOTIFICATION_REGISTER =
  contract<NotificationRegisterContract>('notification.register');

// Identity holds the digest. Only the four combinations in the reviewed proposal exist.
const subjectRef = z.string().regex(/^notification\.delivery\/v1\/[a-f0-9]{64}$/);
export const firstDeliveryChoices = z.array(
  z.strictObject({ ...body, subjectRef, isSynthetic: z.boolean() }),
);
export const firstDeliveryRequest = z.strictObject({
  subjectRef,
  justification: z.string().trim().min(10).max(500),
});
export const firstDeliveryActivation = z.strictObject({ subjectRef, approvalId: z.uuidv7() });
export type FirstDeliveryChoice = z.infer<typeof firstDeliveryChoices>[number];
export interface FirstDeliveryContract {
  readonly choices: (caller: Caller) => Promise<FirstDeliveryChoice[]>;
  readonly request: (
    caller: Caller,
    input: z.infer<typeof firstDeliveryRequest>,
  ) => Promise<{ readonly requestId: string; readonly expiresAt: Date }>;
  readonly activate: (
    caller: Caller,
    input: z.infer<typeof firstDeliveryActivation>,
  ) => Promise<void>;
}
export const FIRST_DELIVERY = contract<FirstDeliveryContract>('notification.firstDelivery');
