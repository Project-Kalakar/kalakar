import { AuditRecorded } from './audit-recorded.js';
import { EventRegistry } from './define.js';

/** Every event defined so far. The compatibility test checks each against its stored schemas. */
export const ALL_EVENTS = new EventRegistry().add(AuditRecorded);
