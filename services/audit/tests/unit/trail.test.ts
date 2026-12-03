import { describe, expect, it } from '@jest/globals';
import type { Pool } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import type { AccessContract, Caller, Decision } from '@kalakar/permissions';
import { mint } from '@kalakar/testing';
import { auditTrail } from '../../src/application/trail.js';

const caller: Caller = {
  actor: mint('user').displayId,
  onBehalfOf: null,
  sessionId: newUuidV7(),
  correlationId: mint('req').displayId,
};
function setUp(decision?: Decision) {
  const asked: { sql: string; params: unknown[] }[] = [];
  const permissions: string[] = [];
  const pool = {
    query: (sql: string, params: unknown[]) => {
      asked.push({ sql, params });
      return Promise.resolve({ rows: [] });
    },
  } as unknown as Pool;
  const access: AccessContract = {
    evaluate: ({ permission }) => {
      permissions.push(permission);
      return Promise.resolve(
        decision ?? {
          kind: 'permit',
          authority: {
            context: {
              actor: caller.actor,
              correlationId: caller.correlationId,
              isSynthetic: true,
            },
            permissionUsed: permission,
            granted: { via: 'direct_grant' },
            elevation: { kind: 'none' },
          },
        },
      );
    },
  };
  return { trail: auditTrail(pool, () => access), asked, permissions };
}

describe('the trail', () => {
  it.each<[number | undefined, number]>([
    [undefined, 51],
    [10, 11],
    [0, 2],
    [-5, 2],
    [5000, 101],
    [2.9, 3],
  ])('reads a page of %s as at most %d rows', async (limit, rows) => {
    const { trail, asked } = setUp();
    await trail.byCorrelation(caller, {
      correlationId: 'req_X',
      ...(limit === undefined ? {} : { limit }),
    });
    expect(asked[0]?.params[1]).toBe(rows);
  });

  it('puts what it was asked into parameters, never into the query', async () => {
    const { trail, asked } = setUp();
    const bad = "x' OR '1'='1";
    await trail.byEntity(caller, { entityType: bad, entityId: bad, after: bad });
    await trail.byPerson(caller, { person: bad, as: 'approver' });
    for (const { sql } of asked) expect(sql).not.toContain(bad);
    expect(asked[0]?.params[0]).toBeNull(); // a cursor that is not one is the first page
    expect(asked[1]?.sql).toContain('approved_by = $3');
  });

  it('is not read without the permission', async () => {
    const { trail, asked, permissions } = setUp({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    await expect(trail.byPerson(caller, { person: 'x', as: 'actor' })).rejects.toThrow('deny');
    await expect(trail.byEntity(caller, { entityType: 'x', entityId: 'y' })).rejects.toThrow();
    await expect(trail.byCorrelation(caller, { correlationId: 'x' })).rejects.toThrow();
    expect(asked).toEqual([]);
    expect(new Set(permissions)).toEqual(new Set(['system.audit.view']));
  });
});
