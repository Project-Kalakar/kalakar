import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import { z } from 'zod';
import { ALL_EVENTS, incompatibilities } from '../../src/index.js';

const schemas = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'schemas');
const schemaOf = (shape: z.ZodRawShape) => z.toJSONSchema(z.object(shape), { io: 'input' });
const base = { a: z.string(), b: z.enum(['x', 'y']), c: z.object({ d: z.int() }) };
const problems = (shape: z.ZodRawShape) => incompatibilities(schemaOf(base), schemaOf(shape));

describe('the additive-only rule (DM-00 §16)', () => {
  it.each<[string, z.ZodRawShape]>([
    ['nothing changed', base],
    ['an optional field', { ...base, e: z.string().optional() }],
    ['a field with a default', { ...base, e: z.int().default(0) }],
    ['a new enum value', { ...base, b: z.enum(['x', 'y', 'z']) }],
    [
      'an optional nested field',
      { ...base, c: z.object({ d: z.int(), f: z.string().optional() }) },
    ],
  ])('allows %s', (_name, shape) => {
    expect(problems(shape)).toEqual([]);
  });

  it.each<[string, z.ZodRawShape, string]>([
    ['a required field added', { ...base, e: z.string() }, '/e: added as required'],
    ['a field made optional', { ...base, a: z.string().optional() }, '/a: made optional'],
    ['a field removed', { b: base.b, c: base.c }, '/a: removed'],
    ['a field retyped', { ...base, a: z.int() }, '/a: type changed'],
    ['a field made nullable', { ...base, a: z.string().nullable() }, '/a: type changed'],
    ['a pattern tightened', { ...base, a: z.string().regex(/^x/) }, '/a: pattern changed'],
    ['an enum value removed', { ...base, b: z.enum(['x']) }, '/b: enum value removed'],
    ['a string closed to an enum', { ...base, a: z.enum(['x']) }, '/a: enum added'],
    ['a nested field removed', { ...base, c: z.object({}) }, '/c/d: removed'],
    ['a nested field retyped', { ...base, c: z.object({ d: z.string() }) }, '/c/d: type changed'],
  ])('refuses %s', (_name, shape, expected) => {
    expect(problems(shape)).toContain(expected);
  });

  it('refuses an optional field made required', () => {
    const before = schemaOf({ a: z.string().optional() });
    expect(incompatibilities(before, schemaOf({ a: z.string() }))).toEqual(['/a: made required']);
  });
});

// schemas/<EventType>.<version>.json is each event's published schema. A file is never edited once
// committed: a change gets a new event_version and a new file, and must stay compatible with every
// earlier one. To write the file of a new version: KALAKAR_WRITE_SCHEMAS=1 pnpm --filter
// @kalakar/events test (it never overwrites an existing file).
describe.each(ALL_EVENTS.all().map((d) => [d.eventType, d] as const))('%s', (type, definition) => {
  const fileOf = (version: number) => path.join(schemas, `${type}.${version.toString()}.json`);

  it('matches its published schema', async () => {
    const file = fileOf(definition.eventVersion);
    if (process.env['KALAKAR_WRITE_SCHEMAS'] === '1' && !existsSync(file)) {
      await mkdir(schemas, { recursive: true });
      await writeFile(file, `${JSON.stringify(definition.jsonSchema(), null, 2)}\n`);
    }
    const published: unknown = JSON.parse(await readFile(file, 'utf8'));
    expect(definition.jsonSchema()).toEqual(published);
  });

  it('is compatible with every earlier version', async () => {
    for (let version = 1; version < definition.eventVersion; version += 1) {
      const older = JSON.parse(await readFile(fileOf(version), 'utf8')) as Record<string, unknown>;
      expect({ version, problems: incompatibilities(older, definition.jsonSchema()) }).toEqual({
        version,
        problems: [],
      });
    }
  });
});
