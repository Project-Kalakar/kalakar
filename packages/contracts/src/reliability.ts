import { contract } from './registry.js';

/** Decision 0107. Only non-personal evidence for the synthetic monthly projection. */
export interface FirstInspection {
  readonly piece: string;
  readonly receivedAt: Date;
  readonly passed: boolean;
}
export const FIRST_INSPECTIONS = contract<{
  read(from: Date, until: Date): Promise<readonly FirstInspection[]>;
}>('hub.firstInspections');

export const ORIGINAL_DISPATCH = contract<{
  read(piece: string, receivedAt: Date): Promise<{ paidAt: Date; dispatchBy: string } | null>;
}>('order.originalDispatch');

export const MAKER_CONFIRMATION = contract<{
  read(
    piece: string,
    paidAt: Date,
    receivedAt: Date,
  ): Promise<{ artisan: string; confirmedAt: Date | null } | null>;
}>('availability.makerConfirmation');
