import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import { DecryptCommand, GenerateDataKeyCommand, GenerateMacCommand } from '@aws-sdk/client-kms';
import { open, pid, sameText, seal, type SealedAs } from '../../src/domain/crypto.js';
import { fixtureHash, NORMALISERS } from '../../src/domain/normalisers/index.js';
import { AUDIT_ACTIONS } from '../../src/events/audit-actions.js';
import {
  awsKeys,
  KeyError,
  keyName,
  keysFromEnv,
  localKeys,
  type KmsSender,
} from '../../src/infrastructure/keys/index.js';
import { REFERENCE } from '../../src/infrastructure/seed.js';

const context = {
  principalId: '01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
  retentionClass: 'identity',
};
const MASTER = Buffer.alloc(32, 7).toString('base64');
const dev = { KALAKAR_ENV: 'test', VAULT_LOCAL_MASTER_KEY: MASTER };
const ARN = 'local:cmk/identity/2026';

const PINNED = [
  ['phone_e164', 1, '1b226eab42f3cf0c6def4a281e2ac5a6b4b7dc249780befc9b6ae97d83a0ccdd'],
  ['email_lower', 1, 'cef40be1439d7390d20d4069d2af1693308303d127f1add0d46c54f4d4b65c2f'],
  ['name_nfc', 1, 'cccf75b954dcfc3a4841c9c7f4f2a9efb442815a82dceacbe5245b29305cafbf'],
];

describe('the normalisers', () => {
  const pairs = NORMALISERS.flatMap((n) =>
    n.fixtures.map(([input, output]) => [n.name, input, output, n] as const),
  );
  it.each(pairs)('%s(%j) is %j', (_name, input, output, n) => {
    expect(n.apply(input)).toBe(output);
  });

  it.each(NORMALISERS.map((n) => [n.name, n] as const))(
    '%s gives the same again: what it returns is already normal',
    (_name, n) => {
      for (const [, output] of n.fixtures) {
        if (output !== null) expect(n.apply(output)).toBe(output);
      }
    },
  );

  // DM-01 §11: a change of code or of behaviour without a new version fails the build.
  it.each(NORMALISERS.map((n) => [n.name, n] as const))('%s is the code it says', (name, n) => {
    const file = new URL(
      `../../src/domain/normalisers/${name.replaceAll('_', '-')}.ts`,
      import.meta.url,
    );
    const source = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    expect(createHash('sha256').update(source).digest('hex')).toBe(n.implementationHash);
  });

  it('behave as they did when version 1 was pinned', () => {
    expect(NORMALISERS.map((n) => [n.name, n.version, fixtureHash(n)])).toEqual(PINNED);
  });
});

describe('encryption', () => {
  const key = randomBytes(32);
  const as: SealedAs = {
    token: 'tok_01J8BT9A62Y33FW0MFWTX1M0SM',
    version: 1,
    principalId: context.principalId,
    tokenClass: 'full_name',
    retentionClass: 'identity',
  };

  it('opens with the same key and row, and shows nothing of the value', () => {
    const sealed = seal(key, 'Synthetic Name', as);
    expect(open(key, sealed, as)).toBe('Synthetic Name');
    expect(sealed.ciphertext.toString('latin1')).not.toContain('Synthetic');
    expect([sealed.nonce.length, sealed.authTag.length]).toEqual([12, 16]);
  });

  it('never seals one value to the same bytes twice', () => {
    expect(seal(key, 'x', as).ciphertext).not.toEqual(seal(key, 'x', as).ciphertext);
  });

  it.each<[string, Partial<SealedAs>]>([
    ['token', { token: 'tok_01J8BT9A62Y33FW0MFWTX1M0SN' }],
    ['version', { version: 2 }],
    ['person', { principalId: '01912f4c-8a31-7c62-9f04-2b7e5d1a6034' }],
    ['class', { tokenClass: 'email' }],
    ['clock', { retentionClass: 'financial' }],
  ])('cannot be moved to another %s', (_name, other) => {
    const sealed = seal(key, 'x', as);
    expect(() => open(key, sealed, { ...as, ...other })).toThrow();
  });

  it('refuses a changed byte or another key', () => {
    const sealed = seal(key, 'x', as);
    const flipped = Buffer.from(sealed.ciphertext);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() => open(key, { ...sealed, ciphertext: flipped }, as)).toThrow();
    expect(() => open(randomBytes(32), sealed, as)).toThrow();
  });

  it('compares texts whole', () => {
    expect(sameText('a', 'a')).toBe(true);
    expect(sameText('a', 'ab')).toBe(false);
    expect(sameText('a', 'b')).toBe(false);
  });
});

describe('the pseudonym', () => {
  // DM-01 §06's known-answer vector.
  const key = createHash('sha256').update('kalakar _pid test vector').digest();
  it.each([
    ['marketing', 'd9213e5b430837b223ee3246c8c91670'],
    ['transactional', '0d90015a7867d11e2ef982386d450a1d'],
  ])('for %s is %s', (purpose, expected) => {
    expect(pid(key, purpose, context.principalId).toString('hex')).toBe(expected);
  });
});

describe('the development keys', () => {
  it.each<[string, Record<string, string>]>([
    ['nothing is set', {}],
    ['KALAKAR_ENV is production', { KALAKAR_ENV: 'production' }],
    ['KALAKAR_ENV is misspelt', { KALAKAR_ENV: 'Development' }],
    ['only NODE_ENV says development', { NODE_ENV: 'development' }],
  ])('refuse to start when %s', (_name, env) => {
    expect(() => localKeys({ ...env, VAULT_LOCAL_MASTER_KEY: MASTER })).toThrow(
      'KEYS.LOCAL_IN_PRODUCTION',
    );
  });

  it.each(['', 'short', Buffer.alloc(31).toString('base64')])(
    'refuse a master key of the wrong size (%j)',
    (key) => {
      expect(() => localKeys({ KALAKAR_ENV: 'test', VAULT_LOCAL_MASTER_KEY: key })).toThrow(
        'KEYS.LOCAL_MASTER_KEY',
      );
    },
  );

  it('wrap and unwrap a key, bound to its person, clock and name', async () => {
    const keys = localKeys(dev);
    const made = await keys.generateDataKey(ARN, context);
    expect(made.plaintext).toHaveLength(32);
    expect(made.wrapped.length).toBeGreaterThanOrEqual(32);
    expect(made.wrapped.includes(made.plaintext)).toBe(false);
    expect(await keys.unwrap(ARN, made.wrapped, context)).toEqual(made.plaintext);
    const others = [
      keys.unwrap('local:cmk/identity/2027', made.wrapped, context),
      keys.unwrap(ARN, made.wrapped, { ...context, retentionClass: 'financial' }),
      keys.unwrap(ARN, made.wrapped, { ...context, principalId: 'other' }),
      keys.unwrap(ARN, Buffer.alloc(60), context),
    ];
    for (const other of others) await expect(other).rejects.toThrow(KeyError);
  });

  it('own only their own names', async () => {
    const keys = localKeys(dev);
    expect(keys.owns(ARN)).toBe(true);
    expect(keys.owns('arn:aws:kms:ap-south-1:000000000000:key/abc')).toBe(false);
    await expect(keys.unwrap('arn:aws:kms:x', Buffer.alloc(60), context)).rejects.toThrow(
      'KEYS.NOT_LOCAL',
    );
  });

  it('give 32 bytes of HMAC, different per pepper', async () => {
    const keys = localKeys(dev);
    const one = await keys.mac('local:pepper/1', Buffer.from('x'));
    expect(one).toHaveLength(32);
    expect(await keys.mac('local:pepper/1', Buffer.from('x'))).toEqual(one);
    expect(await keys.mac('local:pepper/2', Buffer.from('x'))).not.toEqual(one);
  });
});

describe('AWS KMS, against a stand-in for its client (the real one is untested: decision 0019)', () => {
  const REAL = 'arn:aws:kms:ap-south-1:000000000000:key/0f0f';
  const answering = (answer: object) => {
    const sent: { input: unknown; name: string }[] = [];
    const client = {
      send: (command: { input: unknown; constructor: { name: string } }) => {
        sent.push({ input: command.input, name: command.constructor.name });
        return Promise.resolve(answer);
      },
    } as unknown as KmsSender;
    return { keys: awsKeys(client), sent };
  };
  const bound = { principal_id: context.principalId, retention_class: 'identity' };

  it('asks for a 256-bit key bound to the person and clock', async () => {
    const { keys, sent } = answering({
      Plaintext: new Uint8Array(32).fill(1),
      CiphertextBlob: new Uint8Array(100).fill(2),
    });
    const made = await keys.generateDataKey(REAL, context);
    expect([made.plaintext.length, made.wrapped.length]).toEqual([32, 100]);
    expect(sent).toEqual([
      {
        name: GenerateDataKeyCommand.name,
        input: { KeyId: REAL, KeySpec: 'AES_256', EncryptionContext: bound },
      },
    ]);
  });

  it('unwraps under the same key and context', async () => {
    const { keys, sent } = answering({ Plaintext: new Uint8Array(32) });
    const wrapped = Buffer.alloc(100, 2);
    expect(await keys.unwrap(REAL, wrapped, context)).toHaveLength(32);
    expect(sent).toEqual([
      {
        name: DecryptCommand.name,
        input: { KeyId: REAL, CiphertextBlob: wrapped, EncryptionContext: bound },
      },
    ]);
  });

  it('asks for an HMAC-SHA-256', async () => {
    const { keys, sent } = answering({ Mac: new Uint8Array(32) });
    expect(await keys.mac(REAL, Buffer.from('x'))).toHaveLength(32);
    expect(sent).toEqual([
      {
        name: GenerateMacCommand.name,
        input: { KeyId: REAL, MacAlgorithm: 'HMAC_SHA_256', Message: Buffer.from('x') },
      },
    ]);
  });

  it('refuses an answer that is not a key', async () => {
    const { keys } = answering({});
    await expect(keys.generateDataKey(REAL, context)).rejects.toThrow('KEYS.BAD_ANSWER');
    await expect(keys.unwrap(REAL, Buffer.alloc(1), context)).rejects.toThrow('KEYS.BAD_ANSWER');
    await expect(keys.mac(REAL, Buffer.alloc(1))).rejects.toThrow('KEYS.BAD_ANSWER');
  });

  it('owns real key names only', () => {
    const { keys } = answering({});
    expect(keys.owns(REAL)).toBe(true);
    expect(keys.owns(ARN)).toBe(false);
    expect(keys.owns('arn:aws:kms:ap-south-1:000000000000:alias/x')).toBe(false);
  });
});

describe('choosing the keys', () => {
  it('has no default', () => {
    expect(() => keysFromEnv({ KALAKAR_ENV: 'test' })).toThrow('KEYS.NOT_CHOSEN');
    expect(() => keysFromEnv({ VAULT_KEYS: 'aws-kms' })).toThrow('KEYS.NO_REGION');
    expect(() => keysFromEnv({ VAULT_KEYS: 'local', VAULT_LOCAL_MASTER_KEY: MASTER })).toThrow(
      'KEYS.LOCAL_IN_PRODUCTION',
    );
    expect(keysFromEnv({ ...dev, VAULT_KEYS: 'local' }).kind).toBe('local');
    expect(keysFromEnv({ VAULT_KEYS: 'aws-kms', VAULT_KMS_REGION: 'ap-south-1' }).kind).toBe(
      'aws-kms',
    );
  });

  it('names a key by setting on AWS and by construction locally', () => {
    const local = localKeys(dev);
    expect(keyName(local, {}, { cmk: 'identity', year: 2026 })).toBe(ARN);
    expect(keyName(local, {}, { pepper: 1 })).toBe('local:pepper/1');
    const aws = keysFromEnv({ VAULT_KEYS: 'aws-kms', VAULT_KMS_REGION: 'ap-south-1' });
    const env = { VAULT_KMS_CMK_IDENTITY_2026: 'a', VAULT_KMS_PEPPER_1: 'b' };
    expect(keyName(aws, env, { cmk: 'identity', year: 2026 })).toBe('a');
    expect(keyName(aws, env, { pepper: 1 })).toBe('b');
    expect(keyName(aws, {}, { pepper: 1 })).toBeUndefined();
  });
});

describe('what is seeded', () => {
  const rowsOf = (table: string) => REFERENCE.find((t) => t.table === table)?.rows ?? [];

  it('is five clocks, eleven classes and ten purposes (DM-01 §06, §08)', () => {
    expect(rowsOf('retention_class')).toHaveLength(5);
    expect(rowsOf('token_class')).toHaveLength(11);
    expect(rowsOf('consent_purpose')).toHaveLength(10);
    expect(rowsOf('consent_purpose')).toContainEqual([
      'gifting_reply',
      'corporate_contact',
      'Reply to a gifting enquiry',
      true,
      true,
    ]);
  });

  it('gives each service one issue grant per class, and nobody a pseudonym token', () => {
    const issues = rowsOf('service_token_grant').filter((row) => row[3] === true);
    const pairs = issues.map((row) => `${String(row[0])} ${String(row[1])}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(rowsOf('service_token_grant').some((row) => row[2] === 'pseudonymous')).toBe(false);
  });

  it('lets a service read back only what a document or a decision says it may', () => {
    const readable = rowsOf('service_token_grant')
      .filter((row) => row[4] === true)
      .map(([service, tokenClass, clock]) => [service, tokenClass, clock].join(' '));
    expect(readable.sort()).toEqual([
      'SVC-01 email identity', // decision 0032
      'SVC-01 full_name identity', // decision 0032
      'SVC-02 full_name identity', // decision 0042
      'SVC-02 phone identity', // decision 0042
      'SVC-09 message_body operational',
      'SVC-09 postal_address operational', // decision 0101: the buyer's own, through readOwn
      'SVC-12 postal_address operational',
      'SVC-13 bank_account financial',
      'SVC-15 email identity',
      'SVC-15 phone identity',
      'SVC-17 full_name operational',
      'SVC-17 message_body operational',
    ]);
  });
});

describe('the audited actions', () => {
  it('fit the registry: formats, one ID form per type, no repeats', () => {
    const forms = new Map<string, string>();
    for (const a of AUDIT_ACTIONS) {
      expect(a.entityType).toMatch(/^[a-z][a-z_]*$/);
      expect(a.action).toMatch(/^[a-z][a-z_]*$/);
      expect(a.entityIdPattern).toMatch(/^\^.*\$$/);
      expect(forms.get(a.entityType) ?? a.entityIdPattern).toBe(a.entityIdPattern);
      forms.set(a.entityType, a.entityIdPattern);
    }
    const keys = AUDIT_ACTIONS.map((a) => `${a.entityType}.${a.action}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
