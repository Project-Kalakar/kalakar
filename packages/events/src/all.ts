import {
  AgreementSigned,
  ArtisanStatusChanged,
  ArtisanVerified,
  PayoutRateChanged,
  PublicProfileChanged,
  ReliabilityRecomputed,
} from './artisan.js';
import { AuditRecorded } from './audit-recorded.js';
import { EventRegistry } from './define.js';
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
  .add(ReliabilityRecomputed);
