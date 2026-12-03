import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { PASSWORD_LENGTH } from './limits.js';

/** Argon2id's costs. They are stored with each hash, so that they can be raised later. */
export interface PasswordCosts {
  readonly memoryKib: number;
  readonly iterations: number;
  readonly parallelism: number;
}

/** Above the floor DM-02 holds (`credential_params_not_weakened`: 19,456 KiB, 2, 1). */
export const PASSWORD_COSTS: PasswordCosts = { memoryKib: 65_536, iterations: 3, parallelism: 1 };

const LENGTH = 32;

/** The hash in the form every Argon2 library reads, its costs included. */
export async function hashPassword(password: string, costs: PasswordCosts): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, costs);
  const text = (bytes: Buffer): string => bytes.toString('base64').replace(/=+$/, '');
  return [
    '',
    'argon2id',
    'v=19',
    `m=${costs.memoryKib.toString()},t=${costs.iterations.toString()},p=${costs.parallelism.toString()}`,
    text(salt),
    text(hash),
  ].join('$');
}

const ENCODED =
  /^\$argon2id\$v=19\$m=([0-9]{1,8}),t=([0-9]{1,4}),p=([0-9]{1,3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const match = ENCODED.exec(encoded);
  if (match === null) return false;
  const [, memory, iterations, parallelism, salt, hash] = match;
  const expected = Buffer.from(hash ?? '', 'base64');
  const given = await derive(password, Buffer.from(salt ?? '', 'base64'), {
    memoryKib: Number(memory),
    iterations: Number(iterations),
    parallelism: Number(parallelism),
  });
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Long enough, and not one character over and over. Whether it has leaked is asked separately.
 * NFC, so that one password typed on two keyboards is one password.
 */
export function passwordIsWeak(password: string): boolean {
  const characters = Array.from(normalised(password));
  return (
    characters.length < PASSWORD_LENGTH || characters.length > 256 || new Set(characters).size < 4
  );
}

const normalised = (password: string): string => password.normalize('NFC');

function derive(password: string, nonce: Buffer, costs: PasswordCosts): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: Buffer.from(normalised(password), 'utf8'),
        nonce,
        parallelism: costs.parallelism,
        tagLength: LENGTH,
        memory: costs.memoryKib,
        passes: costs.iterations,
      },
      (error, key) => {
        if (error === null) resolve(Buffer.from(key));
        else reject(error);
      },
    );
  });
}
