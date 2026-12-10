import { z } from 'zod';

/**
 * An applicant captured with no signal (task 1.76, decisions 0043, 0053 and 0055), sealed on the
 * phone to a key only Artisan (SVC-02) holds. The phone cannot open what it sealed: the key it seals
 * with is made for that one entry and dropped. Only the applicant ID is in the clear, so the queue can
 * tell entries apart and a retry is the same applicant; it is bound to the ciphertext.
 *
 * One ephemeral ECDH P-256 key per entry, HKDF-SHA-256, AES-256-GCM. The same code seals in the
 * browser and opens in Artisan: Web Crypto in both.
 */
export const FIELD_SEAL_VERSION = 1;

export interface FieldEntry {
  readonly applicantId: string;
  readonly clusterId: string;
  readonly craft: string;
  readonly fullName: string;
  readonly phone: string;
  /** ISO instant of the visit. */
  readonly visitedAt: string;
  readonly workObserved: boolean;
  /** The member of staff who captured it: the same person must send it (decision 0033). */
  readonly visitor: string;
}

export const sealedFieldEntry = z.strictObject({
  v: z.literal(FIELD_SEAL_VERSION),
  keyId: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  applicantId: z.uuidv7(),
  epk: z.strictObject({
    kty: z.literal('EC'),
    crv: z.literal('P-256'),
    x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    y: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  data: z.string().regex(/^[A-Za-z0-9_-]{24,16384}$/),
});
export type SealedFieldEntry = z.infer<typeof sealedFieldEntry>;

/** The public half of Artisan's field key, as a phone keeps it. */
export interface FieldPublicKey {
  readonly kty: 'EC';
  readonly crv: 'P-256';
  readonly x: string;
  readonly y: string;
}

const fieldEntryShape = z.strictObject({
  applicantId: z.uuidv7(),
  clusterId: z.uuidv7(),
  craft: z.string(),
  fullName: z.string(),
  phone: z.string(),
  visitedAt: z.iso.datetime(),
  workObserved: z.boolean(),
  visitor: z.string(),
});

const subtle = (): SubtleCrypto => globalThis.crypto.subtle;
const text = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A short name for a public key, so an entry says which key it was sealed to. */
export async function fieldKeyId(key: FieldPublicKey): Promise<string> {
  const digest = await subtle().digest('SHA-256', text.encode(`${key.crv}.${key.x}.${key.y}`));
  return toBase64Url(new Uint8Array(digest)).slice(0, 16);
}

async function sealingKey(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  keyId: string,
  applicantId: string,
): Promise<CryptoKey> {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: text.encode(applicantId),
      info: text.encode(`kalakar.field-entry.v${String(FIELD_SEAL_VERSION)}.${keyId}`),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const importPublic = (jwk: FieldPublicKey) =>
  subtle().importKey(
    'jwk',
    { ...jwk, ext: true },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

/** Seals one entry to Artisan's public key. The phone keeps only what this returns. */
export async function sealFieldEntry(
  key: FieldPublicKey,
  entry: FieldEntry,
): Promise<SealedFieldEntry> {
  const keyId = await fieldKeyId(key);
  const ephemeral = (await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as { readonly privateKey: CryptoKey; readonly publicKey: CryptoKey };
  const aes = await sealingKey(
    ephemeral.privateKey,
    await importPublic(key),
    keyId,
    entry.applicantId,
  );
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: text.encode(entry.applicantId) },
    aes,
    text.encode(JSON.stringify(entry)),
  );
  const epk = await subtle().exportKey('jwk', ephemeral.publicKey);
  return sealedFieldEntry.parse({
    v: FIELD_SEAL_VERSION,
    keyId,
    applicantId: entry.applicantId,
    epk: { kty: epk.kty, crv: epk.crv, x: epk.x, y: epk.y },
    iv: toBase64Url(iv),
    data: toBase64Url(new Uint8Array(data)),
  });
}

/**
 * Opens one sealed entry with Artisan's private key. Throws if it was sealed to another key, was
 * changed on the way, or does not hold an entry for the applicant it names.
 */
export async function openFieldEntry(
  privateKey: CryptoKey,
  keyId: string,
  sealed: SealedFieldEntry,
): Promise<FieldEntry> {
  if (sealed.keyId !== keyId) throw new Error('FIELD.OTHER_KEY');
  const aes = await sealingKey(
    privateKey,
    await importPublic(sealed.epk),
    keyId,
    sealed.applicantId,
  );
  const plain = await subtle().decrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64Url(sealed.iv),
      additionalData: text.encode(sealed.applicantId),
    },
    aes,
    fromBase64Url(sealed.data),
  );
  const entry = fieldEntryShape.parse(JSON.parse(new TextDecoder().decode(plain)));
  if (entry.applicantId !== sealed.applicantId) throw new Error('FIELD.OTHER_APPLICANT');
  return entry;
}
