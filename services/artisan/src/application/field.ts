import { createPrivateKey, createPublicKey } from 'node:crypto';
import type { ArtisanContract } from '@kalakar/contracts';
import {
  fieldKeyId,
  openFieldEntry,
  sealedFieldEntry,
  type FieldPublicKey,
} from '@kalakar/contracts/field';
import { isUuidV7 } from '@kalakar/ids';
import { authorise } from '@kalakar/permissions';
import { Personal } from '@kalakar/privacy';
import { ArtisanError } from '../domain/errors.js';
import type { ArtisanDeps } from './deps.js';

/**
 * How long a phone may capture without signal on one kit: the oldest visit Artisan accepts
 * (decision 0033), so nothing a kit seals can be too old to be kept when it is sent.
 */
export const FIELD_KIT_DAYS = 30;

/** Artisan's field key: the private half opens what phones seal (decision 0055). */
export interface FieldKey {
  readonly privateKey: CryptoKey;
  readonly publicKey: FieldPublicKey;
  readonly keyId: string;
}

/**
 * `ARTISAN_FIELD_KEY`: an ECDH P-256 private key, PKCS #8 DER in base64. Null when it is not set:
 * capturing without signal is then off, and the health page says so.
 */
export async function fieldKeyFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): Promise<FieldKey | null> {
  const text = env['ARTISAN_FIELD_KEY']?.trim();
  if (!text) return null;
  let der: Buffer;
  let jwk: { readonly x?: string; readonly y?: string };
  try {
    der = Buffer.from(text, 'base64');
    const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('not P-256');
    }
    jwk = createPublicKey(key).export({ format: 'jwk' });
  } catch {
    throw new ArtisanError('ARTISAN.FIELD_KEY_UNREADABLE');
  }
  const privateKey = await globalThis.crypto.subtle.importKey(
    'pkcs8',
    new Uint8Array(der),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const publicKey: FieldPublicKey = { kty: 'EC', crv: 'P-256', x: jwk.x ?? '', y: jwk.y ?? '' };
  return { privateKey, publicKey, keyId: await fieldKeyId(publicKey) };
}

/**
 * Field intake without signal (task 1.76, decisions 0043, 0053, 0055). While online, a visitor's phone
 * takes a kit: Artisan's public key and the cluster. Offline, each applicant is sealed to that key and
 * queued; the phone cannot read it back. Online again, the same person sends each sealed entry, and it
 * is captured exactly as an online one is, under the applicant ID the phone made.
 */
export function fieldIntake(
  deps: ArtisanDeps & { readonly fieldKey: FieldKey | null; readonly now?: () => Date },
  capture: ArtisanContract['captureFieldApplicant'],
): Pick<ArtisanContract, 'fieldKit' | 'captureSealedApplicant'> {
  const now = deps.now ?? (() => new Date());
  const key = (): FieldKey => {
    if (deps.fieldKey === null) throw new ArtisanError('ARTISAN.FIELD_INTAKE_OFF');
    return deps.fieldKey;
  };
  return {
    async fieldKit(caller, clusterId) {
      const { publicKey, keyId } = key();
      if (!isUuidV7(clusterId)) throw new ArtisanError('ARTISAN.BAD_CLUSTER');
      // Only someone who may capture applicants in this cluster takes a kit for it.
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'artisan.create',
        scope: { cluster: clusterId },
      });
      const { rows } = await deps.pool.query<{ name: string }>(
        `SELECT cluster_name AS name FROM app.cluster WHERE cluster_id = $1 AND status = 'active'`,
        [clusterId],
      );
      const [cluster] = rows;
      if (cluster === undefined) throw new ArtisanError('ARTISAN.CLUSTER_NOT_ACTIVE');
      const issuedAt = now();
      return {
        clusterId,
        clusterName: cluster.name,
        visitor: authority.context.actor,
        publicKey,
        keyId,
        issuedAt,
        expiresAt: new Date(issuedAt.getTime() + FIELD_KIT_DAYS * 86_400_000),
      };
    },
    async captureSealedApplicant(caller, sealed) {
      const { privateKey, keyId } = key();
      const parsed = sealedFieldEntry.safeParse(sealed);
      if (!parsed.success) throw new ArtisanError('ARTISAN.SEALED_UNREADABLE');
      // Sealed to a key Artisan no longer holds: the phone took its kit before the key changed.
      if (parsed.data.keyId !== keyId) throw new ArtisanError('ARTISAN.SEALED_OTHER_KEY');
      let entry;
      try {
        entry = await openFieldEntry(privateKey, keyId, parsed.data);
      } catch {
        throw new ArtisanError('ARTISAN.SEALED_UNREADABLE');
      }
      // The person who saw the work sends it (decision 0033), not whoever holds the phone now.
      if (entry.visitor !== caller.actor) throw new ArtisanError('ARTISAN.NOT_THE_VISITOR');
      return capture(caller, {
        applicantId: entry.applicantId,
        clusterId: entry.clusterId,
        craft: entry.craft,
        fullName: Personal.of(entry.fullName),
        phone: Personal.of(entry.phone),
        visitedAt: new Date(entry.visitedAt),
        workObserved: entry.workObserved,
      });
    },
  };
}
