import { auditRecorded, type AuditEntry } from '@kalakar/audit';
import type { AuditAction } from '@kalakar/contracts';
import type { ClientSession, Db } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';

const uuidV7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

export const MEDIA_AUDIT_ACTIONS: readonly AuditAction[] = [
  {
    serviceId: 'SVC-07',
    retentionClass: 'standard',
    entityType: 'media_intake_rule',
    entityIdPattern: uuidV7,
    action: 'published',
    changeKind: 'create',
    description: 'Publish a two-person media intake rule',
  },
  ...(
    [
      ['opened', 'create', 'Open an image upload session'],
      ['received', 'update', 'Receive an image in quarantine'],
      ['expired', 'update', 'Expire an image upload session'],
      ['video_opened', 'create', 'Open a multipart video upload'],
      ['video_received', 'update', 'Receive a video in quarantine'],
      ['video_expired', 'update', 'Expire an unfinished multipart video upload'],
    ] as const
  ).map(
    ([action, changeKind, description]) =>
      ({
        serviceId: 'SVC-07',
        retentionClass: 'standard',
        entityType: 'media_upload_session',
        entityIdPattern: uuidV7,
        action,
        changeKind,
        description,
      }) as const,
  ),
  ...(
    [
      ['video_sanitised', 'Store a verified private video master and purge its source'],
      ['video_rejected', 'Reject video at intake or a measured gate'],
      [
        'video_approved',
        'Publish checked video outputs after another person reviews picture and audio',
      ],
      ['video_review_rejected', 'Reject a recording at staff review'],
      ['video_withdrawn', 'Take down all three public video outputs'],
      ['video_queued', 'Send checked video outputs to the private review queue'],
      ['sanitised', 'Re-encode an upload without its metadata and purge the raw file'],
      ['rejected', 'Reject a picture, with the stage and its reasons'],
      ['queued_for_review', 'Pass the gates and wait for a person to review'],
      ['filed', 'File a picture as internal evidence'],
      ['approved', 'Approve a picture as its second person and publish it'],
      ['withdrawn', 'Withdraw a published picture from view, keeping it private'],
    ] as const
  ).map(
    ([action, description]) =>
      ({
        serviceId: 'SVC-07',
        retentionClass: 'standard',
        entityType: 'media_asset',
        entityIdPattern: uuidV7,
        action,
        changeKind: 'update',
        description,
      }) as const,
  ),
];

export function writeMediaAudit(
  db: Db,
  session: ClientSession,
  entry: Omit<AuditEntry, 'serviceId'>,
): Promise<void> {
  return writeMongoOutbox(
    db,
    session,
    'kalakar.platform.audit.v1',
    auditRecorded({ ...entry, serviceId: 'SVC-07' }),
    1,
  );
}
