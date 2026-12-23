import { generateKeyPairSync, sign } from 'node:crypto';
import { expect, it } from '@jest/globals';
import { recoveryEvidence } from '../../src/recovery.js';

// A disposable signer. No deployment key or real recovery record.
const pair = generateKeyPairSync('ed25519');
const env = {
  RECOVERY_DEPLOYMENT: 'synthetic',
  RECOVERY_PUBLIC_KEY: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
};
const at = new Date('2026-12-22T12:00:00.000Z');
const backup = {
  completedAt: '2026-12-21T19:00:00.000Z',
  postgres: true,
  wal: true,
  mongo: true,
  eventArchive: true,
  encrypted: true,
  offsiteVerified: true,
};
const restore = {
  backupAt: '2026-12-20T19:00:00.000Z',
  startedAt: '2026-12-21T10:00:00.000Z',
  completedAt: '2026-12-21T10:18:00.000Z',
  isolated: true,
  fullRecoveryVerified: true,
};
const record = { deployment: 'synthetic', reportedAt: at.toISOString(), backup, restore };
function signed(value: unknown) {
  const report = JSON.stringify(value);
  return JSON.stringify({
    report,
    signature: sign(null, Buffer.from(report), pair.privateKey).toString('base64'),
  });
}
const read = (value: unknown) => recoveryEvidence(env, at, () => Promise.resolve(signed(value)));
const invalid = {
  state: 'invalid',
  reportedAt: null,
  backupAt: null,
  restoreStartedAt: null,
  restoredAt: null,
};
it('accepts only a signed report for this deployment and separates backup from restore', async () => {
  expect(await read(record)).toEqual({
    state: 'verified',
    reportedAt: record.reportedAt,
    backupAt: backup.completedAt,
    restoreStartedAt: restore.startedAt,
    restoredAt: restore.completedAt,
  });
  expect(await read({ ...record, restore: null })).toMatchObject({
    state: 'verified',
    backupAt: backup.completedAt,
    restoredAt: null,
  });
  expect(await read({ ...record, restore: null, backup: null })).toMatchObject({
    state: 'verified',
    backupAt: null,
    restoredAt: null,
  });
  for (const change of [
    { deployment: 'other' },
    { reportedAt: '2026-12-22T12:00:00.001Z' },
    { reportedAt: '2026-12-21T18:59:59.999Z' },
    { backup: null },
    { backup: { ...backup, completedAt: '2026-12-19T01:00:00.000Z' } },
    { restore: { ...restore, startedAt: restore.completedAt } },
    { restore: { ...restore, startedAt: '2026-12-20T01:00:00.000Z' } },
    { restore: { ...restore, completedAt: '2026-12-22T13:00:00.000Z' } },
    { restore: { ...restore, isolated: false } },
    { restore: { ...restore, fullRecoveryVerified: false } },
    { extra: 'unused' },
    ...['postgres', 'wal', 'mongo', 'eventArchive', 'encrypted', 'offsiteVerified'].map((k) => ({
      backup: { ...backup, [k]: false },
    })),
  ])
    expect(await read({ ...record, ...change })).toEqual(invalid);
});
it('rejects edits or unavailable evidence, never reads the record on a laptop stack', async () => {
  const load = () => Promise.resolve(signed(record));
  for (const KALAKAR_ENV of ['development', 'test']) {
    expect(
      await recoveryEvidence({ ...env, KALAKAR_ENV }, at, () => {
        throw new Error('unexpected read');
      }),
    ).toEqual({ ...invalid, state: 'absent' });
  }
  expect(await recoveryEvidence({}, at, load)).toEqual({ ...invalid, state: 'absent' });
  expect(await recoveryEvidence({ RECOVERY_DEPLOYMENT: 'synthetic' }, at, load)).toEqual(invalid);
  expect(await recoveryEvidence(env, at, () => Promise.reject(new Error('private file')))).toEqual(
    invalid,
  );
  expect(
    await recoveryEvidence(env, at, () =>
      Promise.resolve(signed(record).replace('10:18', '10:19')),
    ),
  ).toEqual(invalid);
  expect(await recoveryEvidence({ ...env, RECOVERY_PUBLIC_KEY: 'wrong' }, at, load)).toEqual(
    invalid,
  );
});
