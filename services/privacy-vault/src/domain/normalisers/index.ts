import { createHash } from 'node:crypto';
import { emailLower } from './email-lower.js';
import { nameNfc } from './name-nfc.js';
import { phoneE164 } from './phone-e164.js';

export interface Normaliser {
  readonly name: string;
  readonly version: number;
  readonly apply: (value: string) => string | null;
  readonly specification: string;
  /** SHA-256 of its source file, checked by a test: a change of code needs a new version. */
  readonly implementationHash: string;
  /** Input and output pairs the code must reproduce. Every value is invented. */
  readonly fixtures: readonly (readonly [string, string | null])[];
}

const cp = String.fromCodePoint;

/**
 * The one implementation of each (DM-01 §11). A normaliser that drifts raises no error: the person
 * simply cannot sign in. So each is pinned twice, by its source and by what it does, and both pins
 * are in the database.
 */
export const NORMALISERS: readonly Normaliser[] = [
  {
    name: 'phone_e164',
    version: 1,
    apply: phoneE164,
    specification:
      'E.164. Spaces, brackets, dots and dashes removed; 00 read as +; ten digits, 0 and ten digits, or 91 and ten digits without a country read as +91; an Indian number is ten digits beginning 6 to 9.',
    implementationHash: '8a1f32f8226ce4e36e7000c98b6c66db8bd80b3c4590dc5605687100c04a87e1',
    fixtures: [
      ['9876543210', '+919876543210'],
      ['+91 98765 43210', '+919876543210'],
      ['+919876543210', '+919876543210'],
      ['098765-43210', '+919876543210'],
      ['919876543210', '+919876543210'],
      ['0091 (98765) 43210', '+919876543210'],
      ['+1 202 555 0143', '+12025550143'],
      ['1234567890', null],
      ['+915876543210', null],
      ['98765', null],
      ['not a number', null],
      ['', null],
    ],
  },
  {
    name: 'email_lower',
    version: 1,
    apply: emailLower,
    specification:
      'Trimmed, NFC, the whole address in lower case. One @, a local part of 1 to 64 characters, a domain of at least two valid labels, at most 254 characters.',
    implementationHash: 'a885430fcb7e82b180088ac54c4f7f89e0398e0cda6dc82a081d650c36c6a051',
    fixtures: [
      ['  Synthetic.Person@Example.TEST ', 'synthetic.person@example.test'],
      ['synthetic+tag@example.test', 'synthetic+tag@example.test'],
      ['two@at@example.test', null],
      ['nodomain@', null],
      ['@example.test', null],
      ['nodot@example', null],
      ['bad@-label.test', null],
      ['a b@example.test', null],
      ['', null],
    ],
  },
  {
    name: 'name_nfc',
    version: 1,
    apply: nameNfc,
    specification: 'Unicode NFC, inner white space collapsed to one space, trimmed, not empty.',
    implementationHash: 'f997f1d81b5b8956e6977b5cc8849d80d0b9bf666925b062e689cdead5998886',
    fixtures: [
      ['  Synthetic   Name ', 'Synthetic Name'],
      [`S${cp(0x61, 0x304)}`, `S${cp(0x101)}`],
      // A composition exclusion: NFC leaves the two characters as they are.
      [cp(0x958), cp(0x915, 0x93c)],
      [`Two${cp(0xa0)}${cp(0x2003)}parts`, 'Two parts'],
      ['   ', null],
      ['', null],
    ],
  },
];

export function normaliser(name: string): Normaliser {
  const found = NORMALISERS.find((n) => n.name === name);
  if (found === undefined) throw new Error(`no normaliser ${name}`);
  return found;
}

export function fixtureHash(n: Normaliser): string {
  return createHash('sha256').update(JSON.stringify(n.fixtures)).digest('hex');
}
