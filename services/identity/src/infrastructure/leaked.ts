import { createHash } from 'node:crypto';

/** Whether a password is in a known leak (blueprint §18, decision 0024). */
export interface LeakedPasswords {
  /** Throws when it cannot tell: an unchecked password is never set. */
  readonly isLeaked: (password: string) => Promise<boolean>;
}

/**
 * Have I Been Pwned's range service. It is sent the first five characters of the password's SHA-1
 * and nothing else, and answers with every ending it knows: it cannot tell which was asked about.
 * Padding hides the size of the answer.
 */
export function pwnedPasswords(get: typeof fetch = fetch): LeakedPasswords {
  return {
    async isLeaked(password) {
      const hash = createHash('sha1')
        .update(password.normalize('NFC'), 'utf8')
        .digest('hex')
        .toUpperCase();
      const response = await get(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
        headers: { 'add-padding': 'true', 'user-agent': 'password-check' },
        signal: AbortSignal.timeout(5_000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('leak check refused');
      const ending = hash.slice(5);
      const lines = (await response.text()).split(/\r?\n/);
      if (!lines.some((line) => /^[0-9A-F]{35}:[0-9]+$/.test(line))) {
        throw new Error('leak check answered something else');
      }
      // A padding line has a count of zero.
      return lines.some((line) => line.startsWith(`${ending}:`) && !line.endsWith(':0'));
    },
  };
}
