/**
 * `name_nfc` version 1: Unicode NFC, inner white space collapsed, trimmed (DM-00 §05). No structure
 * is imposed: many artisans use one name. Returns null for an empty name.
 */
export function nameNfc(value: string): string | null {
  const name = value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  return name === '' ? null : name;
}
