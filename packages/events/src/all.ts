import {
  AgreementSigned,
  ArtisanStatusChanged,
  ArtisanVerified,
  PayoutRateChanged,
  PublicProfileChanged,
  ReliabilityRecomputed,
} from './artisan.js';
import { GiftingEnquiryReceived } from './corporate.js';
import { AuditRecorded } from './audit-recorded.js';
import {
  ConfidenceChanged,
  PiecesReserved,
  ReservationConfirmed,
  ReservationExpired,
  ReservationReleased,
} from './availability.js';
import {
  BatchArrived,
  BatchDispatched,
  BatchReconciled,
  BatchSealed,
  ConsignmentStatusChanged,
  DiscrepancyRaised,
} from './batch.js';
import { EventRegistry } from './define.js';
import type { Envelope } from './envelope.js';
import {
  DamageRecorded,
  ItemDispatched,
  ItemPacked,
  ItemReceived,
  QCFailed,
  QCPassed,
} from './hub.js';
import { AssetApproved, AssetRejected, AssetWithdrawn } from './media.js';
import {
  PieceCreated,
  PieceListed,
  PieceLocationChanged,
  PieceReadyReported,
  PieceRetired,
  PieceStateChanged,
} from './piece.js';
import {
  OrderCancelled,
  OrderClosed,
  OrderDelivered,
  OrderPaid,
  OrderPlaced,
  ReturnReceived,
  ReturnRequested,
} from './order.js';
import {
  CreditNoteIssued,
  InvoiceIssued,
  PaymentCaptured,
  PaymentFailed,
  RefundCompleted,
  SettlementReconciled,
} from './payment.js';
import {
  PayoutFailed,
  PayoutReleased,
  PayoutScheduled,
  PostingRecorded,
  ReserveShortfallForecast,
} from './payout.js';
import { NotificationFailed, NotificationQueued, NotificationSent } from './notification.js';
import { ProvenanceRecorded, VerificationReferenceMinted } from './provenance.js';
import {
  CollectionChanged,
  CraftUpdated,
  ListingPublished,
  ListingUnpublished,
  ListingUpdated,
} from './listing.js';
import {
  InvitationAccepted,
  MfaEnrolled,
  RoleGranted,
  RoleRevoked,
  StepUpPerformed,
  UserRegistered,
} from './identity.js';
import {
  ConsentRecorded,
  ConsentWithdrawn,
  ErasureCompleted,
  ErasureRequested,
  ExportCompleted,
} from './privacy.js';

/** Every event defined so far. The compatibility test checks each against its stored schemas. */
export const ALL_EVENTS = new EventRegistry()
  .add(AuditRecorded)
  .add(ConsentRecorded)
  .add(ConsentWithdrawn)
  .add(ErasureRequested)
  .add(ErasureCompleted)
  .add(ExportCompleted)
  .add(UserRegistered)
  .add(RoleGranted)
  .add(RoleRevoked)
  .add(MfaEnrolled)
  .add(InvitationAccepted)
  .add(StepUpPerformed)
  .add(ArtisanVerified)
  .add(AgreementSigned)
  .add(PublicProfileChanged)
  .add(PayoutRateChanged)
  .add(ArtisanStatusChanged)
  .add(ReliabilityRecomputed)
  .add(AssetApproved)
  .add(AssetRejected)
  .add(AssetWithdrawn)
  .add(PieceCreated)
  .add(PieceStateChanged)
  .add(PieceListed)
  .add(PieceRetired)
  .add(PieceLocationChanged)
  .add(PieceReadyReported)
  .add(VerificationReferenceMinted)
  .add(ProvenanceRecorded)
  .add(ListingPublished)
  .add(ListingUpdated)
  .add(ListingUnpublished)
  .add(CraftUpdated)
  .add(CollectionChanged)
  .add(BatchSealed)
  .add(BatchDispatched)
  .add(BatchArrived)
  .add(BatchReconciled)
  .add(DiscrepancyRaised)
  .add(ConsignmentStatusChanged)
  .add(ItemReceived)
  .add(QCPassed)
  .add(QCFailed)
  .add(ItemPacked)
  .add(ItemDispatched)
  .add(DamageRecorded)
  .add(InvoiceIssued)
  .add(CreditNoteIssued)
  .add(OrderDelivered)
  .add(OrderPlaced)
  .add(OrderCancelled)
  .add(PayoutScheduled)
  .add(PayoutReleased)
  .add(PayoutFailed)
  .add(ReserveShortfallForecast)
  .add(PostingRecorded)
  .add(NotificationQueued)
  .add(NotificationSent)
  .add(NotificationFailed)
  .add(PiecesReserved)
  .add(ReservationConfirmed)
  .add(ReservationExpired)
  .add(ReservationReleased)
  .add(ConfidenceChanged)
  .add(PaymentCaptured)
  .add(PaymentFailed)
  .add(RefundCompleted)
  .add(SettlementReconciled)
  .add(OrderPaid)
  .add(OrderClosed)
  .add(GiftingEnquiryReceived)
  .add(ReturnRequested)
  .add(ReturnReceived);

/** An event as the archive keeps it: without the fields its definition leaves out (decision 0034). */
export function archivedForm(envelope: Envelope): Envelope {
  const leftOut = ALL_EVENTS.find(envelope.event_type)?.notArchived;
  if (leftOut === undefined) return envelope;
  const payload = { ...envelope.payload };
  for (const field of leftOut) payload[field] = null;
  return { ...envelope, payload };
}
