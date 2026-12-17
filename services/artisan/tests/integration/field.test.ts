import { createHash, generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ARTISAN_DESK,
  ContractRegistry,
  STAFF,
  VAULT,
  type ArtisanContract,
  type RunningModule,
  type StaffContract,
} from '@kalakar/contracts';
import { sealFieldEntry, type FieldEntry, type FieldPublicKey } from '@kalakar/contracts/field';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessRequest,
  type Caller,
  type Decision,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { ARTISAN } from '../../src/index.js';

// Field intake with no signal (task 1.76, decision 0055): a phone seals each applicant to Artisan's
// key and the person who captured it sends it later. The people and values here are invented.
const DATABASE = 'kalakar_artisan';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const visitor = person();
const colleague = person();
let denied: Permission | undefined;
let lastAsked: AccessRequest | undefined;
/** Every value the vault stand-in was given, by class. */
const tokenised: { tokenClass: string; value: string }[] = [];

const fieldKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ format: 'der', type: 'pkcs8' })
    .toString('base64');

let database: TestPostgres | undefined;
let base: Record<string, string> = {};
const running: RunningModule[] = [];

async function start(env: Record<string, string>): Promise<ArtisanContract> {
  const contracts = new ContractRegistry();
  contracts.bind(ACCESS, {
    evaluate: (request) => {
      lastAsked = request;
      const { caller, permission } = request;
      if (
        ![visitor.actor, colleague.actor].includes(caller.actor) ||
        permission === denied ||
        !permission.startsWith('artisan.')
      ) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      return Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic: true },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation: { kind: 'none' },
        },
      });
    },
  });
  contracts.bind(STAFF, {} as StaffContract);
  const index = (value: string) => createHash('sha256').update(value).digest();
  contracts.bind(VAULT, {
    tokenise: (_service, { tokenClass, value }) => {
      tokenised.push({ tokenClass, value: value.reveal() });
      return Promise.resolve({
        token: toDisplayId('tok', newId('tok')),
        bidx: tokenClass === 'phone' ? index(value.reveal()) : null,
      });
    },
    detokenise: () => Promise.reject(new Error('No fixture detokenisation')),
    readOwn: () => Promise.reject(new Error('An artisan is not a buyer')),
    blindIndex: (_service, _class, value) => Promise.resolve(index(value.reveal())),
    consentState: () => Promise.resolve(null),
    principalOf: () => Promise.reject(new Error('not called')),
  });
  const module = await ARTISAN.start({
    env,
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  running.push(module);
  return contracts.resolve(ARTISAN_DESK);
}

let desk: ArtisanContract;
let clusterId: string;

beforeAll(async () => {
  database = await startPostgres(['DM-05']);
  const connection = database.connection(DATABASE, `${DATABASE}_app`);
  base = {
    KALAKAR_ENV: 'test',
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: String(connection.port),
    KLK_PG_TRUST: 'true',
  };
  await ARTISAN.seed?.({
    env: {
      ...base,
      ARTISAN_CLUSTER_SEED: JSON.stringify([
        {
          code: 'TEST',
          name: 'Synthetic cluster',
          stateCode: 'HP',
          district: 'Synthetic district',
          batchWeekday: 3,
          openedAt: '2026-12-01',
        },
      ]),
    },
    auditActions: [],
  });
  desk = await start({ ...base, ARTISAN_FIELD_KEY: fieldKey() });
  const [cluster] = await desk.listClusters(visitor);
  if (cluster === undefined) throw new Error('Expected the synthetic cluster');
  clusterId = cluster.id;
}, 180_000);

afterAll(async () => {
  for (const module of running) await module.stop?.();
  await database?.stop();
});

let phones = 0;
function entryFor(over: Partial<FieldEntry> = {}): FieldEntry {
  phones += 1;
  return {
    applicantId: newUuidV7(),
    clusterId,
    craft: toDisplayId('craft', newId('craft')),
    fullName: 'Synthetic Offline Applicant',
    phone: '+9198766' + String(10000 + phones),
    visitedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    workObserved: true,
    visitor: visitor.actor,
    ...over,
  };
}

describe('a phone’s kit', () => {
  it('holds Artisan’s public key, the cluster and the visitor, for thirty days', async () => {
    const kit = await desk.fieldKit(visitor, clusterId);
    expect(lastAsked).toMatchObject({
      permission: 'artisan.create',
      scope: { cluster: clusterId },
    });
    expect(kit).toMatchObject({
      clusterId,
      clusterName: 'Synthetic cluster',
      visitor: visitor.actor,
      publicKey: { kty: 'EC', crv: 'P-256' },
    });
    expect(kit.expiresAt.getTime() - kit.issuedAt.getTime()).toBe(30 * 86_400_000);
    expect(JSON.stringify(kit)).not.toMatch(/"d"/);
  });

  it('is only for someone who may capture applicants in an active cluster', async () => {
    denied = 'artisan.create';
    await expect(desk.fieldKit(visitor, clusterId)).rejects.toBeInstanceOf(NotPermitted);
    denied = undefined;
    await expect(desk.fieldKit(visitor, 'not-a-cluster')).rejects.toMatchObject({
      code: 'ARTISAN.BAD_CLUSTER',
    });
    await expect(desk.fieldKit(visitor, newUuidV7())).rejects.toMatchObject({
      code: 'ARTISAN.CLUSTER_NOT_ACTIVE',
    });
  });
});

describe('an applicant captured with no signal', () => {
  it('is kept as if captured online, by the person who captured it, once', async () => {
    const kit = await desk.fieldKit(visitor, clusterId);
    const entry = entryFor();
    const sealed = await sealFieldEntry(kit.publicKey, entry);
    const before = tokenised.length;
    const kept = await desk.captureSealedApplicant(visitor, sealed);
    expect(kept).toMatchObject({
      applicantId: entry.applicantId,
      clusterId,
      craft: entry.craft,
      state: 'visited',
      visitedAt: new Date(entry.visitedAt),
    });
    expect(tokenised.slice(before)).toEqual([
      { tokenClass: 'phone', value: entry.phone },
      { tokenClass: 'full_name', value: entry.fullName },
    ]);
    // Sent again after a lost answer, or sealed again: the same applicant, and nothing new issued.
    expect(await desk.captureSealedApplicant(visitor, sealed)).toEqual(kept);
    expect(
      await desk.captureSealedApplicant(visitor, await sealFieldEntry(kit.publicKey, entry)),
    ).toEqual(kept);
    expect(tokenised).toHaveLength(before + 2);
    const waiting = await desk.listApplicants(visitor, clusterId);
    expect(waiting.filter(({ applicantId }) => applicantId === entry.applicantId)).toHaveLength(1);
    // The visitor captured it, so someone else decides (decision 0033).
    await expect(
      desk.approveApplicant(visitor, { applicantId: entry.applicantId, village: 'Synthetic' }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SAME_PERSON' });
  });

  it('is sent only by the person who captured it, before anything reaches the vault', async () => {
    const kit = await desk.fieldKit(visitor, clusterId);
    const sealed = await sealFieldEntry(kit.publicKey, entryFor());
    const before = tokenised.length;
    await expect(desk.captureSealedApplicant(colleague, sealed)).rejects.toMatchObject({
      code: 'ARTISAN.NOT_THE_VISITOR',
    });
    denied = 'artisan.create';
    await expect(desk.captureSealedApplicant(visitor, sealed)).rejects.toBeInstanceOf(NotPermitted);
    denied = undefined;
    expect(tokenised).toHaveLength(before);
  });

  it('is refused when it was changed, sealed to another key or not an entry at all', async () => {
    const kit = await desk.fieldKit(visitor, clusterId);
    const sealed = await sealFieldEntry(kit.publicKey, entryFor());
    const flip = (value: string) => (value.startsWith('A') ? 'B' : 'A') + value.slice(1);
    await expect(
      desk.captureSealedApplicant(visitor, { ...sealed, data: flip(sealed.data) }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SEALED_UNREADABLE' });
    await expect(
      desk.captureSealedApplicant(visitor, { ...sealed, applicantId: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SEALED_UNREADABLE' });
    await expect(
      desk.captureSealedApplicant(visitor, { ...sealed, v: 2 } as never),
    ).rejects.toMatchObject({ code: 'ARTISAN.SEALED_UNREADABLE' });
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
      format: 'jwk',
    });
    const elsewhere: FieldPublicKey = {
      kty: 'EC',
      crv: 'P-256',
      x: other.x ?? '',
      y: other.y ?? '',
    };
    await expect(
      desk.captureSealedApplicant(visitor, await sealFieldEntry(elsewhere, entryFor())),
    ).rejects.toMatchObject({ code: 'ARTISAN.SEALED_OTHER_KEY' });
  });

  it('keeps Artisan’s own rules: work seen, a visit of the last thirty days', async () => {
    const { publicKey } = await desk.fieldKit(visitor, clusterId);
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
    for (const entry of [entryFor({ visitedAt: old }), entryFor({ workObserved: false })]) {
      await expect(
        desk.captureSealedApplicant(visitor, await sealFieldEntry(publicKey, entry)),
      ).rejects.toMatchObject({ code: 'ARTISAN.BAD_VISIT' });
    }
  });
});

describe('the field key', () => {
  it('is off when not set: the health page says so, and every step refuses', async () => {
    const off = await start(base);
    expect(
      running
        .at(-1)
        ?.health?.filter(({ name }) => name === 'artisan-field-intake')
        .map(({ off: isOff }) => isOff),
    ).toEqual([true]);
    expect(
      running[0]?.health
        ?.filter(({ name }) => name === 'artisan-field-intake')
        .map(({ off: isOff }) => isOff === true),
    ).toEqual([false]);
    await expect(off.fieldKit(visitor, clusterId)).rejects.toMatchObject({
      code: 'ARTISAN.FIELD_INTAKE_OFF',
    });
    const kit = await desk.fieldKit(visitor, clusterId);
    await expect(
      off.captureSealedApplicant(visitor, await sealFieldEntry(kit.publicKey, entryFor())),
    ).rejects.toMatchObject({ code: 'ARTISAN.FIELD_INTAKE_OFF' });
  });

  it.each([
    ['not a key', 'bm90IGEga2V5'],
    [
      'another curve',
      generateKeyPairSync('ec', { namedCurve: 'secp384r1' })
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
    ],
  ])('refuses to start on %s', async (_what, key) => {
    await expect(start({ ...base, ARTISAN_FIELD_KEY: key })).rejects.toMatchObject({
      code: 'ARTISAN.FIELD_KEY_UNREADABLE',
    });
  });
});
