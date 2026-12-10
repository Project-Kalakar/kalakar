import { describe, expect, it } from '@jest/globals';
import {
  fieldKeyId,
  openFieldEntry,
  sealFieldEntry,
  sealedFieldEntry,
  type FieldEntry,
  type FieldPublicKey,
} from '../../src/field.js';

// An entry sealed on a phone opens only with Artisan's private key (task 1.76, decision 0055). The
// person and the values are invented.
const subtle = globalThis.crypto.subtle;
const keyPair = async () => {
  const pair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as { readonly privateKey: CryptoKey; readonly publicKey: CryptoKey };
  const jwk = await subtle.exportKey('jwk', pair.publicKey);
  const publicKey: FieldPublicKey = { kty: 'EC', crv: 'P-256', x: jwk.x ?? '', y: jwk.y ?? '' };
  return { privateKey: pair.privateKey, publicKey, keyId: await fieldKeyId(publicKey) };
};
const entry: FieldEntry = {
  applicantId: '01a26205-033e-787f-86af-dc4d0314088c',
  clusterId: '01a26205-033e-787f-86af-dc4d0314088d',
  craft: 'craft_01M9H0A0SYF46VMPKS3GSBPAY9',
  fullName: 'Synthetic Field Applicant',
  phone: '+919876500123',
  visitedAt: '2026-12-10T06:30:00.000Z',
  workObserved: true,
  visitor: 'user_01M9H0A0SYF46VMPKS3GSBPAY9',
};
const flip = (value: string) => (value.startsWith('A') ? 'B' : 'A') + value.slice(1);

describe('a sealed field entry', () => {
  it('opens with Artisan’s private key to exactly what was sealed', async () => {
    const { privateKey, publicKey, keyId } = await keyPair();
    const sealed = await sealFieldEntry(publicKey, entry);
    expect(sealed).toMatchObject({ v: 1, keyId, applicantId: entry.applicantId });
    expect(await openFieldEntry(privateKey, keyId, sealed)).toEqual(entry);
  });

  it('holds nothing personal in the clear', async () => {
    const { publicKey } = await keyPair();
    const sealed = JSON.stringify(await sealFieldEntry(publicKey, entry));
    for (const value of [entry.fullName, entry.phone, '9876500123', entry.craft, entry.visitor]) {
      expect(sealed).not.toContain(value);
    }
  });

  it('is different each time it is sealed, so two equal entries cannot be told equal', async () => {
    const { publicKey } = await keyPair();
    const [a, b] = [await sealFieldEntry(publicKey, entry), await sealFieldEntry(publicKey, entry)];
    expect(a.data).not.toBe(b.data);
    expect(a.epk).not.toEqual(b.epk);
  });

  it('does not open with another key, changed, or under another applicant', async () => {
    const ours = await keyPair();
    const theirs = await keyPair();
    const sealed = await sealFieldEntry(ours.publicKey, entry);
    await expect(openFieldEntry(theirs.privateKey, theirs.keyId, sealed)).rejects.toThrow(
      'FIELD.OTHER_KEY',
    );
    await expect(openFieldEntry(theirs.privateKey, ours.keyId, sealed)).rejects.toThrow();
    await expect(
      openFieldEntry(ours.privateKey, ours.keyId, { ...sealed, data: flip(sealed.data) }),
    ).rejects.toThrow();
    await expect(
      openFieldEntry(ours.privateKey, ours.keyId, { ...sealed, iv: flip(sealed.iv) }),
    ).rejects.toThrow();
    await expect(
      openFieldEntry(ours.privateKey, ours.keyId, {
        ...sealed,
        applicantId: '01a26205-033e-787f-86af-dc4d0314088e',
      }),
    ).rejects.toThrow();
  });

  it('is refused in any other shape before anything is opened', () => {
    expect(sealedFieldEntry.safeParse({ v: 2 }).success).toBe(false);
    expect(
      sealedFieldEntry.safeParse({
        v: 1,
        keyId: 'short',
        applicantId: entry.applicantId,
        epk: {},
        iv: '',
        data: '',
      }).success,
    ).toBe(false);
  });
});
