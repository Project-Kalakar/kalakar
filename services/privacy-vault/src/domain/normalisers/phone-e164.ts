/**
 * `phone_e164` version 1: E.164, with +91 for a number written without a country (DM-00 §05).
 * Indian mobile numbers are ten digits beginning 6 to 9. Returns null for anything else.
 */
export function phoneE164(value: string): string | null {
  const compact = value.normalize('NFKC').replace(/[\s().-]/g, '');
  const digits = /^(?:\+|00)/.test(compact) ? compact.replace(/^(?:\+|00)/, '') : null;
  let full: string;
  if (digits !== null) full = digits;
  else if (/^[0-9]{10}$/.test(compact)) full = `91${compact}`;
  else if (/^0[0-9]{10}$/.test(compact)) full = `91${compact.slice(1)}`;
  else if (/^91[0-9]{10}$/.test(compact)) full = compact;
  else return null;
  if (!/^[1-9][0-9]{7,14}$/.test(full)) return null;
  if (full.startsWith('91') && !/^91[6-9][0-9]{9}$/.test(full)) return null;
  return `+${full}`;
}
