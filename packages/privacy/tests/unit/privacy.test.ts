import { inspect } from 'node:util';
import { describe, expect, it } from '@jest/globals';
import { newId } from '@kalakar/ids';
import {
  classifyField,
  Personal,
  redact,
  redactText,
  vaultClient,
  type Subject,
  type VaultContract,
} from '../../src/index.js';

// Synthetic values only (plan §B14): example.test is reserved, and these numbers are invented.
const EMAIL = 'synthetic.person@example.test';
const PHONE = '+91 98765 43210';

describe('a personal value in memory', () => {
  const value = Personal.of(EMAIL);

  it.each<[string, () => string]>([
    ['a template string', () => `to ${value as unknown as string}`],
    ['concatenation', () => 'x' + (value as unknown as string)],
    ['JSON', () => JSON.stringify({ value })],
    ['inspect, as a logger uses', () => inspect({ nested: { value } }, { showHidden: true })],
    ['String()', () => String(value)],
    ['object keys and values', () => JSON.stringify(Object.entries(value))],
    ['a spread copy', () => JSON.stringify(Object.assign({}, value))],
    [
      'the prototype walked by hand',
      () =>
        JSON.stringify(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(value) as object)),
    ],
  ])('does not show in %s', (_name, show) => {
    expect(show()).not.toContain('synthetic');
    expect(show()).not.toContain('example.test');
  });

  it('comes out only through reveal', () => {
    expect(value.reveal()).toBe(EMAIL);
  });

  it('is told apart from an object with the same methods', () => {
    expect(Personal.is(value)).toBe(true);
    expect(Personal.is({ reveal: () => EMAIL })).toBe(false);
    expect(Personal.is(EMAIL)).toBe(false);
    expect(Personal.is(null)).toBe(false);
  });
});

describe('field names', () => {
  it.each<[string, string]>([
    ['email_token', 'token'],
    ['ip_token', 'token'],
    ['phone_bidx_v1', 'blind_index'],
    ['bidx', 'blind_index'],
    ['email', 'personal'],
    ['emailAddress', 'personal'],
    ['contact.phone', 'personal'],
    ['postal-address', 'personal'],
    ['full_name', 'personal'],
    ['user_agent', 'personal'],
    ['password', 'personal'],
    ['refreshToken', 'personal'],
    ['authorization', 'personal'],
    ['craft_name', 'other'],
    ['display_id', 'other'],
    ['amount_minor', 'other'],
    ['description', 'other'],
    ['code', 'other'],
    ['reason_code', 'other'],
    ['recovery_code', 'personal'],
  ])('%s is %s', (name, kind) => {
    expect(classifyField(name)).toBe(kind);
  });
});

describe('the log redactor', () => {
  it.each<[string, string]>([
    ['an email', EMAIL],
    ['a phone with spaces', PHONE],
    ['a phone without', '9876543210'],
    ['a phone with dashes', '98765-43210'],
    ['a UPI address', 'synthetic@okbank'],
    ['a PAN', 'ABCDE1234F'],
    ['a GSTIN', '29ABCDE1234F1Z5'],
    ['an IFSC', 'ABCD0123456'],
    ['a bank account', '123456789012'],
    ['an IPv4 address', '203.0.113.7'],
    ['an IPv6 address', '2001:db8::7'],
    ['a compressed IPv6 address', '::1'],
    ['a bearer token', 'Bearer abc.def-ghi'],
    ['a JWT', 'eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.c2ln'],
  ])('removes %s from any text', (_name, text) => {
    const out = redactText(`before ${text} after`);
    expect(out).not.toContain(text);
    expect(out).toMatch(/^before .*\[redacted\].* after$/);
    expect(JSON.stringify(redact({ note: `about ${text}.` }))).not.toContain(text);
  });

  it.each([
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    '2026-12-03T10:00:00.000Z',
    '2026-12-03',
    'kalakar.platform.privacy.v1',
    'outbox.purged',
    'services/privacy-vault',
    '123456',
    'a plain sentence, with 12 pieces at 14:30',
  ])('keeps %s', (text) => {
    expect(redact({ value: text })).toEqual({ value: text });
  });

  it('removes a personal field whatever its value looks like', () => {
    expect(
      redact({
        full_name: 'Synthetic',
        contact: { phone: 'x', village: 'kept' },
        email_bidx_v1: Buffer.alloc(32),
        email_token: 'tok_01J8BT9A62Y33FW0MFWTX1M0SM',
        people: [{ email: 'x' }],
      }),
    ).toEqual({
      full_name: '[redacted]',
      contact: { phone: '[redacted]', village: 'kept' },
      email_bidx_v1: '[redacted]',
      email_token: 'tok_01J8BT9A62Y33FW0MFWTX1M0SM',
      people: [{ email: '[redacted]' }],
    });
  });

  it('removes a raw value found in a token field', () => {
    expect(redact({ email_token: EMAIL })).toEqual({ email_token: '[redacted]' });
  });

  it('removes a phone held as a number, and keeps counts and money', () => {
    expect(redact({ ref: 919876543210, big: 919876543210n })).toEqual({
      ref: '[redacted]',
      big: '[redacted]',
    });
    expect(redact({ rows: 12, price_minor: 91987654321000n, sentAt: 1796000000000 })).toEqual({
      rows: 12,
      price_minor: '91987654321000',
      sentAt: 1796000000000,
    });
  });

  it("gives an error's kind and code, never its message", () => {
    const error = Object.assign(new Error(`Key (email)=(${EMAIL}) already exists`), {
      code: '23505',
    });
    expect(redact({ error })).toEqual({ error: { error: 'Error', code: '23505' } });
    const odd = Object.assign(new Error('x'), { code: `bad ${EMAIL}` });
    expect(redact(odd)).toEqual({ error: 'Error' });
  });

  it('refuses what has no settled form', () => {
    class Row {
      constructor(readonly note = EMAIL) {}
    }
    expect(
      redact({ row: new Row(), buffer: Buffer.from(EMAIL), map: new Map([[1, EMAIL]]) }),
    ).toEqual({ row: '[redacted]', buffer: '[redacted]', map: '[redacted]' });
    expect(redact({ f: () => EMAIL, v: Personal.of(EMAIL) })).toEqual({
      f: '[redacted]',
      v: '[redacted]',
    });
  });
});

describe('the vault client', () => {
  const subject: Subject = { type: 'buyer', ref: newId('user') };
  const vault = (decision: 'granted' | 'withdrawn' | null): VaultContract => ({
    tokenise: () => Promise.reject(new Error('not called')),
    detokenise: () => Promise.reject(new Error('not called')),
    readOwn: () => Promise.reject(new Error('not called')),
    blindIndex: (service) => Promise.resolve(Buffer.from(service)),
    consentState: () =>
      Promise.resolve(decision === null ? null : { decision, noticeVersion: 1, consentSeq: 1 }),
    principalOf: () => Promise.reject(new Error('not called')),
  });

  it('calls as the service it was made for', async () => {
    const client = vaultClient('SVC-01', () => vault(null));
    expect((await client.blindIndex('email', Personal.of(EMAIL))).toString()).toBe('SVC-01');
    expect(() => vaultClient('identity', () => vault(null))).toThrow('not a service');
  });

  it.each<['granted' | 'withdrawn' | null, boolean]>([
    ['granted', true],
    ['withdrawn', false],
    [null, false],
  ])('a decision of %s means consent is %s', async (decision, expected) => {
    expect(
      await vaultClient('SVC-15', () => vault(decision)).hasConsent(subject, 'marketing'),
    ).toBe(expected);
  });

  it('a vault that cannot answer is not a yes', async () => {
    const client = vaultClient('SVC-15', () => {
      throw new Error('not bound');
    });
    await expect(client.hasConsent(subject, 'marketing')).rejects.toThrow('not bound');
  });
});

it('redacts a note and its temporary key by field name', () => {
  expect(
    JSON.stringify(redact({ note: 'synthetic secret', buyer_note_key: 'synthetic secret' })),
  ).not.toContain('synthetic secret');
});
