import { AUDIT_TRAIL, type AuditLine, type ContractResolver } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

function toLine(line: AuditLine) {
  const {
    auditRef,
    occurredAt,
    recordedAt,
    service,
    entityType,
    entityId,
    action,
    changeKind,
    actor,
    onBehalfOf,
    permissionUsed,
    grantedVia,
    roleId,
    sessionId,
    elevation,
    elevationId,
    approvedBy,
    before,
    after,
    correlationId,
    causationId,
    isSynthetic,
  } = line;
  return {
    auditRef,
    occurredAt: occurredAt.toISOString(),
    recordedAt: recordedAt.toISOString(),
    service,
    entityType,
    entityId,
    action,
    changeKind,
    actor,
    onBehalfOf,
    permissionUsed,
    grantedVia,
    roleId,
    sessionId,
    elevation,
    elevationId,
    approvedBy,
    before,
    after,
    correlationId,
    causationId,
    isSynthetic,
  };
}

export function auditRoutes(contracts: ContractResolver): readonly Route[] {
  return [
    operation('audit', async (input, _request, caller) => {
      const audit = contracts.resolve(AUDIT_TRAIL);
      const actor = staffCaller(caller);
      const cursor = input.after === undefined ? {} : { after: input.after };
      switch (input.by) {
        case 'entity': {
          const page = await audit.byEntity(actor, {
            ...cursor,
            entityType: input.entityType,
            entityId: input.entityId,
          });
          return { body: { lines: page.lines.map(toLine), next: page.next } };
        }
        case 'person': {
          const page = await audit.byPerson(actor, {
            ...cursor,
            person: input.person,
            as: input.as,
          });
          return { body: { lines: page.lines.map(toLine), next: page.next } };
        }
        case 'request': {
          const page = await audit.byCorrelation(actor, {
            ...cursor,
            correlationId: input.correlationId,
          });
          return { body: { lines: page.lines.map(toLine), next: page.next } };
        }
      }
    }),
  ];
}
