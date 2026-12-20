import type { Personal } from '@kalakar/privacy';
import { contract } from './registry.js';
import type { GiftingInput } from './buyer.js';

export type GiftingSubmission = Omit<
  GiftingInput,
  'company' | 'name' | 'email' | 'phone' | 'message' | 'nonce'
> & {
  readonly company: Personal;
  readonly name: Personal;
  readonly email: Personal;
  readonly phone: Personal;
  readonly message: Personal;
  readonly nonce: Personal;
};

export interface GiftingContract {
  readonly receive: (
    submission: GiftingSubmission,
    correlationId: string,
  ) => Promise<{ reference: string } | null>;
}
export const GIFTING = contract<GiftingContract>('corporate.gifting');
