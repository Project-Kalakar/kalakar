import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';
import {
  CreateSecretCommand,
  DeleteSecretCommand,
  GetSecretValueCommand,
} from '@aws-sdk/client-secrets-manager';
import {
  ALL_PERMISSIONS,
  permissionSpec,
  SYSTEM_PRINCIPALS,
  type Permission,
} from '@kalakar/permissions';
import { SignJWT } from 'jose';
import {
  ACCESS_TOKEN_MS,
  APPROVAL_MS,
  INVITATION_MS,
  LOCK_MS,
  PASSWORD_LENGTH,
  STAFF_SESSION_MS,
  STEP_UP_MS,
  WRONG_TRIES,
} from '../../src/domain/limits.js';
import {
  hashPassword,
  PASSWORD_COSTS,
  passwordIsWeak,
  verifyPassword,
} from '../../src/domain/password.js';
import { beyond, ROLES, seededRole } from '../../src/domain/roles.js';
import { hashToken, newSecretToken } from '../../src/domain/tokens.js';
import {
  matchTotp,
  newTotpSecret,
  otpauthUri,
  stepStart,
  totpCode,
  totpStep,
} from '../../src/domain/totp.js';
import { AUDIT_ACTIONS } from '../../src/events/audit-actions.js';
import { accessTokens, accessTokensFromEnv } from '../../src/infrastructure/access-token.js';
import { pwnedPasswords } from '../../src/infrastructure/leaked.js';
import {
  awsSecrets,
  localSecrets,
  secretsFromEnv,
  type SecretsSender,
} from '../../src/infrastructure/secrets/index.js';

const at = (text: string) => new Date(text);
const NOW = at('2026-12-03T10:00:00Z');

describe('the limits are decision 0024’s', () => {
  it('in minutes, hours and tries', () => {
    expect([ACCESS_TOKEN_MS, STEP_UP_MS, LOCK_MS].map((ms) => ms / 60_000)).toEqual([15, 15, 15]);
    expect([STAFF_SESSION_MS, INVITATION_MS, APPROVAL_MS].map((ms) => ms / 3_600_000)).toEqual([
      8, 48, 24,
    ]);
    expect([WRONG_TRIES, PASSWORD_LENGTH]).toEqual([5, 12]);
  });
});

describe('authenticator codes', () => {
  // RFC 6238 appendix B: the SHA-1 secret "12345678901234567890", last six of its eight digits.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('at %d seconds is %s', (seconds, code) => {
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code);
  });

  it('are accepted for this step and its neighbours, and no further', () => {
    const step = totpStep(NOW);
    for (const offset of [-1, 0, 1]) {
      expect(matchTotp(secret, totpCode(secret, step + offset), NOW, null)).toBe(step + offset);
    }
    for (const offset of [-2, 2]) {
      expect(matchTotp(secret, totpCode(secret, step + offset), NOW, null)).toBeNull();
    }
  });

  it('work once: not again, and not an older one after a newer', () => {
    const step = totpStep(NOW);
    expect(matchTotp(secret, totpCode(secret, step), NOW, step)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step - 1), NOW, step)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step + 1), NOW, step)).toBe(step + 1);
    expect(totpStep(stepStart(step))).toBe(step);
  });

  it.each(['', '12345', '1234567', 'abcdef', '１２３４５６'])('refuse %j', (code) => {
    expect(matchTotp(secret, code, NOW, null)).toBeNull();
  });

  it('come from secrets of 160 bits, in what an authenticator reads', () => {
    const made = newTotpSecret();
    expect(made).toMatch(/^[A-Z2-7]{32}$/);
    expect(newTotpSecret()).not.toBe(made);
    const uri = new URL(otpauthUri(made, 'user_01J8BT9A62Y33FW0MFWTX1M0SM'));
    expect(uri.searchParams.get('secret')).toBe(made);
    expect(uri.searchParams.get('issuer')).toBe('Kalakar');
    expect(uri.href).not.toContain('@');
  });
});

describe('passwords', () => {
  const cheap = { memoryKib: 19_456, iterations: 2, parallelism: 1 };

  it('are above the floor DM-02 holds', () => {
    expect(PASSWORD_COSTS.memoryKib).toBeGreaterThanOrEqual(19_456);
    expect(PASSWORD_COSTS.iterations).toBeGreaterThanOrEqual(2);
  });

  it('verify, and only the right one', async () => {
    const hash = await hashPassword('correct horse battery', cheap);
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('correct horse batterz', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
    expect(await hashPassword('correct horse battery', cheap)).not.toBe(hash);
  });

  // A known answer from the Argon2 reference implementation, so that the format is the standard's.
  it('reads a hash made elsewhere', async () => {
    const theirs =
      '$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc';
    expect(await verifyPassword('password', theirs)).toBe(true);
  });

  it('are the same however their characters are composed', async () => {
    const cp = String.fromCodePoint;
    const hash = await hashPassword(`long enough ${cp(0x101)}`, cheap);
    expect(await verifyPassword(`long enough ${cp(0x61, 0x304)}`, hash)).toBe(true);
  });

  it.each(['', 'plain', '$argon2i$v=19$m=65536,t=2,p=1$c2FsdA$aGFzaA', '$argon2id$v=19$m=1$x$y'])(
    'refuse a hash that is not one (%j)',
    async (hash) => {
      expect(await verifyPassword('anything', hash)).toBe(false);
    },
  );

  it.each([
    ['', true],
    ['elevenchars', true],
    ['twelve chars', false],
    ['aaaaaaaaaaaaaaaa', true],
    ['abababababababab', true],
    ['x'.repeat(257), true],
  ])('weak: %j is %s', (password, weak) => {
    expect(passwordIsWeak(password)).toBe(weak);
  });
});

describe('the leak check', () => {
  // SHA-1 of "password": 5BAA6 1E4C9B93F3F0682250B6CF8331B7EE68FD8.
  const SUFFIX = '1E4C9B93F3F0682250B6CF8331B7EE68FD8';
  const answering = (body: string, status = 200) => {
    const asked: { url: string; init: RequestInit | undefined }[] = [];
    const get = ((url: string, init?: RequestInit) => {
      asked.push({ url, init });
      return Promise.resolve(new Response(body, { status }));
    }) as unknown as typeof fetch;
    return { check: pwnedPasswords(get), asked };
  };
  const other = `${'0'.repeat(35)}:3`;

  it('sends five characters of the fingerprint and nothing else', async () => {
    const { check, asked } = answering(`${other}\r\n${SUFFIX}:99`);
    expect(await check.isLeaked('password')).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    const headers = new Headers(asked[0]?.init?.headers);
    expect([...headers.keys()].sort()).toEqual(['add-padding', 'user-agent']);
    expect(JSON.stringify(asked)).not.toContain('1E4C9');
    expect(JSON.stringify(asked)).not.toContain('password"');
    expect(asked[0]?.init?.body).toBeUndefined();
  });

  it('is no for a password it does not list, and for a padding line', async () => {
    expect(await answering(other).check.isLeaked('password')).toBe(false);
    expect(await answering(`${other}\r\n${SUFFIX}:0`).check.isLeaked('password')).toBe(false);
  });

  it('is never a guess: anything but a proper answer throws', async () => {
    await expect(answering('', 503).check.isLeaked('x')).rejects.toThrow();
    await expect(answering('<html>').check.isLeaked('x')).rejects.toThrow();
    await expect(answering('').check.isLeaked('x')).rejects.toThrow();
    const down = (() => Promise.reject(new Error('down'))) as unknown as typeof fetch;
    await expect(pwnedPasswords(down).isLeaked('x')).rejects.toThrow('down');
  });
});

describe('bearer secrets', () => {
  it('are 256 bits, and only their hash is kept', () => {
    const { token, hash } = newSecretToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(hash).toHaveLength(32);
    expect(hashToken(token)).toEqual(hash);
    expect(newSecretToken().token).not.toBe(token);
  });
});

describe('access tokens', () => {
  const pair = () => generateKeyPairSync('ed25519').privateKey;
  const key = pair();
  const tokens = accessTokens(key);
  const claims = {
    actor: 'user_01J8BT9A62Y33FW0MFWTX1M0SM',
    sessionId: '01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    onBehalfOf: null,
    userAgentToken: 'tok_01J8BT9A62Y33FW0MFWTX1M0SM',
  };
  const later = (ms: number) => new Date(NOW.getTime() + ms);

  it('say who and which session, and nothing about what they may do', async () => {
    const token = await tokens.sign(claims, NOW, ACCESS_TOKEN_MS);
    expect(await tokens.verify(token, NOW)).toEqual(claims);
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString(),
    ) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'sid', 'sub', 'uat']);
  });

  it('expire', async () => {
    const token = await tokens.sign(claims, NOW, ACCESS_TOKEN_MS);
    expect(await tokens.verify(token, later(ACCESS_TOKEN_MS - 1000))).not.toBeNull();
    expect(await tokens.verify(token, later(ACCESS_TOKEN_MS))).toBeNull();
  });

  it('of another key, a changed one, or none at all are refused', async () => {
    const token = await tokens.sign(claims, NOW, ACCESS_TOKEN_MS);
    expect(await accessTokens(pair()).verify(token, NOW)).toBeNull();
    const [head, , signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'user_x', sid: 'y' })).toString('base64url');
    expect(await tokens.verify(`${head ?? ''}.${forged}.${signature ?? ''}`, NOW)).toBeNull();
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    expect(await tokens.verify(`${none}.${token.split('.')[1] ?? ''}.`, NOW)).toBeNull();
    for (const bad of ['', 'a', 'a.b.c']) expect(await tokens.verify(bad, NOW)).toBeNull();
  });

  it('signed with the public key as a shared secret are refused', async () => {
    const der = createPublicKey(key).export({ format: 'der', type: 'spki' });
    const kid = (
      JSON.parse(
        Buffer.from(
          (await tokens.sign(claims, NOW, 1000)).split('.')[0] ?? '',
          'base64url',
        ).toString(),
      ) as { kid: string }
    ).kid;
    const confused = await new SignJWT({ sid: claims.sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid })
      .setSubject(claims.actor)
      .setIssuer('kalakar')
      .setAudience('kalakar-api')
      .setIssuedAt(Math.floor(NOW.getTime() / 1000))
      .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 60)
      .sign(der);
    expect(await tokens.verify(confused, NOW)).toBeNull();
  });

  it('of another issuer or audience are refused', async () => {
    for (const [issuer, audience] of [
      ['other', 'kalakar-api'],
      ['kalakar', 'other'],
    ] as const) {
      const kid = (
        JSON.parse(
          Buffer.from(
            (await tokens.sign(claims, NOW, 1000)).split('.')[0] ?? '',
            'base64url',
          ).toString(),
        ) as { kid: string }
      ).kid;
      const token = await new SignJWT({ sid: claims.sessionId })
        .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT', kid })
        .setSubject(claims.actor)
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt(Math.floor(NOW.getTime() / 1000))
        .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 60)
        .sign(key);
      expect(await tokens.verify(token, NOW)).toBeNull();
    }
  });

  it('of the key before are good until they expire', async () => {
    const token = await tokens.sign(claims, NOW, ACCESS_TOKEN_MS);
    const rotated = accessTokens(pair(), createPublicKey(key));
    expect(await rotated.verify(token, NOW)).toEqual(claims);
  });

  it('need a key of the right kind', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(() => accessTokens(rsa)).toThrow('not Ed25519');
    expect(() => accessTokensFromEnv({})).toThrow('missing setting');
    const der = key.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    expect(() => accessTokensFromEnv({ IDENTITY_JWT_PRIVATE_KEY: der })).not.toThrow();
  });
});

describe('the development secret store', () => {
  const folders: string[] = [];
  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });
  const ID = '01912f4c-8a31-7c62-9f04-2b7e5d1a6033';
  const env = async (over: Record<string, string> = {}) => {
    const folder = await mkdtemp(path.join(tmpdir(), 'klk-secrets-'));
    folders.push(folder);
    return {
      KALAKAR_ENV: 'test',
      IDENTITY_LOCAL_SECRETS_KEY: Buffer.alloc(32, 9).toString('base64'),
      IDENTITY_LOCAL_SECRETS_DIR: folder,
      ...over,
    };
  };

  it('refuses production, by its own check', async () => {
    for (const KALAKAR_ENV of ['production', '', 'dev']) {
      const settings = await env({ KALAKAR_ENV });
      expect(() => localSecrets(settings)).toThrow('SECRETS.LOCAL_IN_PRODUCTION');
    }
  });

  it('keeps a secret encrypted on disk', async () => {
    const settings = await env();
    const store = localSecrets(settings);
    const reference = await store.put(ID, 'SYNTHETICSECRET');
    expect(reference).toBe(`local:totp/${ID}`);
    expect(await store.get(reference)).toBe('SYNTHETICSECRET');
    const [file] = await readdir(settings.IDENTITY_LOCAL_SECRETS_DIR);
    const bytes = await readFile(path.join(settings.IDENTITY_LOCAL_SECRETS_DIR, file ?? ''));
    expect(bytes.includes('SYNTHETICSECRET')).toBe(false);
    await store.remove(reference);
    await expect(store.get(reference)).rejects.toThrow('SECRETS.UNREADABLE');
  });

  it('never overwrites, and reads nothing it did not write', async () => {
    const settings = await env();
    const store = localSecrets(settings);
    const reference = await store.put(ID, 'x');
    await expect(store.put(ID, 'y')).rejects.toThrow();
    const otherKey = localSecrets({
      ...settings,
      IDENTITY_LOCAL_SECRETS_KEY: Buffer.alloc(32, 1).toString('base64'),
    });
    await expect(otherKey.get(reference)).rejects.toThrow('SECRETS.UNREADABLE');
    for (const bad of ['local:totp/../../.env', 'arn:aws:x', `local:totp/${ID}/..`]) {
      await expect(store.get(bad)).rejects.toThrow('SECRETS.NOT_LOCAL');
    }
  });

  it('is never a default', async () => {
    expect(() => secretsFromEnv({})).toThrow('SECRETS.NOT_CHOSEN');
    expect(() => secretsFromEnv({ IDENTITY_SECRETS: 'aws' })).toThrow('SECRETS.NO_REGION');
    const settings = await env({ IDENTITY_SECRETS: 'local' });
    expect(() => secretsFromEnv(settings)).not.toThrow();
  });
});

describe('AWS Secrets Manager, against a stand-in for its client (the real one is untested)', () => {
  const answering = (answer: object) => {
    const sent: { name: string; input: unknown }[] = [];
    const client = {
      send: (command: { input: unknown; constructor: { name: string } }) => {
        sent.push({ name: command.constructor.name, input: command.input });
        return Promise.resolve(answer);
      },
    } as unknown as SecretsSender;
    return { store: awsSecrets(client), sent };
  };

  it('creates, reads and deletes by its reference', async () => {
    const { store, sent } = answering({ ARN: 'arn:x', SecretString: 's' });
    expect(await store.put('id', 'secret')).toBe('arn:x');
    expect(await store.get('arn:x')).toBe('s');
    await store.remove('arn:x');
    expect(sent.map(({ name }) => name)).toEqual([
      CreateSecretCommand.name,
      GetSecretValueCommand.name,
      DeleteSecretCommand.name,
    ]);
    expect(sent[0]?.input).toEqual({
      Name: 'kalakar/identity/totp/id',
      SecretString: 'secret',
      ClientRequestToken: 'id',
    });
  });

  it('refuses an empty answer', async () => {
    const { store } = answering({});
    await expect(store.put('id', 's')).rejects.toThrow('SECRETS.BAD_ANSWER');
    await expect(store.get('arn:x')).rejects.toThrow('SECRETS.BAD_ANSWER');
  });
});

describe('the roles (decision 0021)', () => {
  const held = (name: string) => new Set<string>(seededRole(name).permissions);
  const people = ALL_PERMISSIONS.filter((key) => permissionSpec(key).machineOnly !== true);

  it('are DM-02’s five, system-marked, and FOUNDER, which is not', () => {
    expect(ROLES.filter((r) => r.isSystem).map((r) => r.name)).toEqual([
      'SUPER_ADMIN',
      'ADMIN',
      'ARTISAN',
      'BUYER',
      'CORPORATE_BUYER',
    ]);
    expect(ROLES.filter((r) => !r.isSystem).map((r) => r.name)).toEqual(['FOUNDER']);
    expect(new Set(ROLES.map((r) => r.roleId)).size).toBe(6);
    for (const role of ROLES) expect(role.name).toMatch(/^[A-Z][A-Z0-9_]{2,31}$/);
  });

  it('SUPER_ADMIN holds everything a person can, and nothing that is a machine’s', () => {
    expect([...held('SUPER_ADMIN')].sort()).toEqual([...people].sort());
  });

  it('FOUNDER holds all of it but the eight', () => {
    expect(people.filter((key) => !held('FOUNDER').has(key)).sort()).toEqual([
      'audit.disposal.request',
      'privacy.budget.raise',
      'privacy.retention.edit',
      'system.flags.edit',
      'system.role.assign',
      'system.role.create',
      'system.role.edit',
      'system.settings.edit',
    ]);
  });

  it('FOUNDER can be the second person for every two-person action', () => {
    const dual = people.filter((key) => permissionSpec(key).sensitivity === 'dual_control');
    expect(dual.length).toBeGreaterThan(15);
    expect(dual.filter((key) => !held('FOUNDER').has(key))).toEqual([]);
  });

  it('ADMIN is daily work: nothing elevated, and none of what was left out', () => {
    for (const key of held('ADMIN')) {
      expect([key, permissionSpec(key as Permission).sensitivity]).toEqual([key, 'standard']);
    }
    const outside =
      /^(privacy|audit|system|engine|notification|availability)\.|^payout\.(release|override|schedule)|bank_details|payout_rate/;
    expect([...held('ADMIN')].filter((key) => outside.test(key))).toEqual([]);
  });

  it('only the founders’ roles open a signed agreement’s scan (decision 0044)', () => {
    expect(
      ROLES.filter((role) => role.permissions.includes('artisan.agreement.scan.view')).map(
        (role) => role.name,
      ),
    ).toEqual(['SUPER_ADMIN', 'FOUNDER']);
  });

  it('the others hold their own account only, and every role holds that', () => {
    for (const name of ['ARTISAN', 'BUYER', 'CORPORATE_BUYER']) {
      expect([...held(name)]).toEqual(['account.self.manage']);
    }
    for (const role of ROLES) expect(role.permissions).toContain('account.self.manage');
  });

  it('nobody is invited to SUPER_ADMIN, or as a customer', () => {
    expect(ROLES.filter((r) => r.invitable).map((r) => r.name)).toEqual(['ADMIN', 'FOUNDER']);
  });

  it('nobody gives what they do not hold', () => {
    expect(beyond(held('FOUNDER'), seededRole('ADMIN').permissions)).toEqual([]);
    expect(beyond(held('ADMIN'), seededRole('FOUNDER').permissions).length).toBeGreaterThan(0);
    expect(beyond(held('FOUNDER'), seededRole('SUPER_ADMIN').permissions)).toHaveLength(8);
  });

  it('machines have roles of their own, with IDs nobody else has', () => {
    const ids = Object.values(SYSTEM_PRINCIPALS).flatMap((p) => [p.userId, p.roleId]);
    expect(new Set([...ids, ...ROLES.map((r) => r.roleId)]).size).toBe(ids.length + ROLES.length);
  });
});

describe('the audited actions', () => {
  it('fit the registry: formats, one ID form per type, no repeats', () => {
    const forms = new Map<string, string>();
    for (const a of AUDIT_ACTIONS) {
      expect(`${a.entityType}.${a.action}`).toMatch(/^[a-z][a-z_]*\.[a-z][a-z_]*$/);
      expect(forms.get(a.entityType) ?? a.entityIdPattern).toBe(a.entityIdPattern);
      forms.set(a.entityType, a.entityIdPattern);
    }
    const keys = AUDIT_ACTIONS.map((a) => `${a.entityType}.${a.action}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
