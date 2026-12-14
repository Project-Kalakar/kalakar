import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

const of =
  (entityType: string, entityIdPattern: string) =>
  (action: string, changeKind: AuditAction['changeKind'], description: string): AuditAction => ({
    entityType,
    serviceId: SERVICE,
    entityIdPattern,
    action,
    changeKind,
    retentionClass: 'financial',
    description,
  });
const posting = of('posting', UUID_V7);
const payout = of('payout', '^po_[0-7][0-9A-HJKMNP-TV-Z]{25}$');
const reserve = of('reserve_movement', UUID_V7);
const proof = of('trial_balance', '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  posting('recorded', 'create', 'Enter an event in the books, for good'),
  payout('scheduled', 'create', "Schedule a delivered piece's maker to be paid"),
  payout('approved', 'update', 'Approve a payout, the first of two people'),
  payout('started', 'update', 'Begin to pay an approved payout from the bank'),
  payout('paid', 'update', "Record the bank's reference of a payout that was paid"),
  payout('failed', 'update', 'Record that the transfer of a payout failed, and why'),
  reserve('recorded', 'create', 'Record money moved at the bank into or out of the payout reserve'),
  proof('proved', 'create', "Prove the day's trial balance and the chain of postings"),
];
