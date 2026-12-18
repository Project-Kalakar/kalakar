/**
 * Which fields hold personal data, by name (DM-00 §14, DM-17 §06). A field is one of:
 *
 * - `token`: a vault token (`…_token`). Not personal by itself; safe to store and to show.
 * - `blind_index`: personal (a guess can be tested against it). Never logged, never published.
 * - `personal`: a value. Only the vault stores one.
 * - `other`: not personal.
 */
export type FieldClass = 'token' | 'blind_index' | 'personal' | 'other';

// DM-17 §06's contact fields, with DM-01 §06's other classes.
const PERSONAL =
  /(^|_)(phone|mobile|msisdn|email|e_mail|address|postal_address|ip|ip_address|user_agent|upi|upi_vpa|vpa|bank_account|account_number|ifsc|gstin|pan|aadhaar|full_name|first_name|last_name|given_name|family_name|display_name|recipient_name|contact_name|message_body|note|buyer_note|buyer_note_key|likeness_ref)$/;
// A credential is not personal data, but it is never logged either.
const SECRET =
  /(^|_)(password|otp|totp|totp_code|recovery_code|secret|access_token|refresh_token|id_token|authorization|cookie|api_key|private_key|link)$/;
const BLIND_INDEX = /(^|_)bidx(_v[0-9]+)?$/;

/** `user.emailAddress`, `email-address` and `email_address` are one name. */
function plainName(name: string): string {
  const last = name.split('.').at(-1) ?? name;
  return last
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replaceAll('-', '_')
    .toLowerCase();
}

export function classifyField(name: string): FieldClass {
  const plain = plainName(name);
  if (BLIND_INDEX.test(plain)) return 'blind_index';
  if (PERSONAL.test(plain) || SECRET.test(plain)) return 'personal';
  if (plain.endsWith('_token')) return 'token';
  return 'other';
}
