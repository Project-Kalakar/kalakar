/**
 * `email_lower` version 1: trimmed, the whole address in lower case (DM-00 §05). One `@` and a
 * valid domain. Returns null for anything else.
 */
export function emailLower(value: string): string | null {
  const email = value.normalize('NFC').trim().toLowerCase();
  if (email.length > 254) return null;
  const match = /^([^\s@"<>(),;:]{1,64})@([^\s@]+)$/.exec(email);
  const domain = match?.[2];
  if (domain === undefined) return null;
  const labels = domain.split('.');
  if (labels.length < 2) return null;
  const valid = labels.every((label) =>
    /^[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?$/u.test(label),
  );
  return valid ? email : null;
}
