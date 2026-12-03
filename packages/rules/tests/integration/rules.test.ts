import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, transaction, type Pool } from '@kalakar/db';
import { mint, startPostgres, type TestPostgres } from '@kalakar/testing';
import { pinOf, ruleByPin, ruleInForce, ruleInForceOrNone } from '../../src/index.js';

let server: TestPostgres;
let pool: Pool;
let pricing: Pool;

// SYNTHETIC rule versions (plan §B14), in DM-11's shape.
const SET = 'availability.village_staleness';
const ids = { one: mint('rule').id, two: mint('rule').id, draft: mint('rule').id };

beforeAll(async () => {
  server = await startPostgres(['DM-11', 'DM-18']);
  await server.asSuperuser('kalakar_availability', 'DELETE FROM app.rule_version');
  await server.asSuperuser(
    'kalakar_availability',
    `INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from, effective_to, body, status, created_by, approved_by) VALUES
       ($1, '${SET}', 1, '2026-01-01Z', '2026-06-01Z', '{"window_days": 11}', 'superseded', 'synthetic', 'synthetic_two'),
       ($2, '${SET}', 2, '2026-06-01Z', NULL, '{"window_days": 22}', 'active', 'synthetic', 'synthetic_two'),
       ($3, '${SET}', 3, '2026-01-01Z', NULL, '{"window_days": 33}', 'draft', 'synthetic', NULL)`,
    [ids.one, ids.two, ids.draft],
  );
  pool = createPool(server.connection('kalakar_availability', 'kalakar_availability_app'));
  pricing = createPool(server.connection('kalakar_eng_pricing', 'kalakar_eng_pricing_app'));
}, 180_000);

afterAll(async () => {
  await Promise.all([pool.end(), pricing.end()]);
  await server.stop();
});

describe('ruleInForce', () => {
  it.each([
    ['2026-01-01T00:00:00.000Z', 1],
    ['2026-05-31T23:59:59.999Z', 1],
    ['2026-06-01T00:00:00.000Z', 2],
    ['2031-01-01T00:00:00.000Z', 2],
  ])('at %s is version %d, a superseded one included', async (at, versionNo) => {
    expect(await ruleInForce(pool, SET, new Date(at))).toMatchObject({ ruleSet: SET, versionNo });
  });

  it('never reads a draft, and never a version before its range', async () => {
    const before = new Date('2025-12-31T23:59:59.999Z');
    await expect(ruleInForce(pool, SET, before)).rejects.toMatchObject({
      code: 'RULE.NONE_IN_FORCE',
    });
    expect(await ruleInForceOrNone(pool, SET, before)).toBeUndefined();
  });

  it('is an error for a set with no version: never a default', async () => {
    await expect(ruleInForce(pool, 'availability.confidence', new Date())).rejects.toMatchObject({
      code: 'RULE.NONE_IN_FORCE',
    });
  });

  it('reads the seed the shipped schema carries, inside a transaction', async () => {
    const rule = await transaction(pricing, { isolation: 'READ COMMITTED' }, (tx) =>
      ruleInForce(tx, 'pricing.bands', new Date('2026-09-01T00:00:00Z')),
    );
    expect(pinOf(rule).text).toBe('pricing.bands@1');
  });
});

describe('ruleByPin', () => {
  it('reads the pinned version whatever is in force now', async () => {
    const first = await ruleInForce(pool, SET, new Date('2026-02-01T00:00:00Z'));
    expect(await ruleByPin(pool, pinOf(first))).toMatchObject({ body: { window_days: 11 } });
  });

  it('refuses a pin whose parts disagree, or that names a draft', async () => {
    const pin = { ruleVersionId: ids.one, ruleSet: SET, versionNo: 1 };
    for (const wrong of [
      { ...pin, versionNo: 2 },
      { ...pin, ruleSet: 'availability.confidence' },
      { ...pin, ruleVersionId: ids.draft, versionNo: 3 },
      { ...pin, ruleVersionId: mint('rule').id },
    ]) {
      await expect(ruleByPin(pool, wrong)).rejects.toMatchObject({ code: 'RULE.NOT_FOUND' });
    }
    await expect(ruleByPin(pool, { ...pin, ruleVersionId: 'x' })).rejects.toMatchObject({
      code: 'RULE.BAD_PIN',
    });
  });
});
