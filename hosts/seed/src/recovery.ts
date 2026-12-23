import { createPublicKey, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  environment,
  recoveryRecord,
  signedRecovery,
  type RecoveryEvidence,
} from '@kalakar/contracts';

const empty = { reportedAt: null, backupAt: null, restoreStartedAt: null, restoredAt: null };

/** Only a deployment can supply evidence. A staging directory or local drill proves nothing here. */
export async function recoveryEvidence(
  env: Readonly<Record<string, string | undefined>>,
  at: Date,
  load: () => Promise<string> = () => readFile('/run/kalakar/recovery.json', 'utf8'),
): Promise<RecoveryEvidence> {
  const deployment = env['RECOVERY_DEPLOYMENT'];
  const publicKey = env['RECOVERY_PUBLIC_KEY'];
  if (environment(env) !== 'production' || (!deployment && !publicKey))
    return { ...empty, state: 'absent' };
  const invalid = { ...empty, state: 'invalid' as const };
  if (!deployment || !publicKey) return invalid;
  try {
    const { report, signature } = signedRecovery.parse(JSON.parse(await load()));
    const key = createPublicKey({
      key: Buffer.from(publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      !verify(null, Buffer.from(report), key, Buffer.from(signature, 'base64'))
    )
      return invalid;
    const record = recoveryRecord.parse(JSON.parse(report));
    const { backup, restore, reportedAt } = record;
    if (record.deployment !== deployment || reportedAt > at.toISOString()) return invalid;
    if (backup !== null && backup.completedAt > reportedAt) return invalid;
    if (
      restore !== null &&
      (backup === null ||
        restore.backupAt > backup.completedAt ||
        restore.backupAt > restore.startedAt ||
        restore.startedAt >= restore.completedAt ||
        restore.completedAt > reportedAt)
    )
      return invalid;
    return {
      state: 'verified',
      reportedAt,
      backupAt: backup?.completedAt ?? null,
      restoreStartedAt: restore?.startedAt ?? null,
      restoredAt: restore?.completedAt ?? null,
    };
  } catch {
    return invalid;
  }
}
