// DM-00 §14 and plan §B5: how every service handles personal data. The vault itself is SVC-20.
export {
  LOCALES,
  type Channel,
  type ConsentInput,
  type Locale,
  type LodgeInput,
  type Lodged,
  type NoticeInput,
  type PrivacyDesk,
  type RequestState,
  type RequestType,
  type RightsRequest,
  type ScopeLine,
} from './desk.js';
export { type Detokenised, type DenialReason } from './detokenised.js';
export { classifyField, type FieldClass } from './fields.js';
export { Personal } from './personal.js';
export { redact, redactText, type Safe } from './redact.js';
export {
  TOKEN_CLASSES,
  vaultClient,
  type ConsentState,
  type DetokeniseRequest,
  type Subject,
  type TokenClass,
  type Tokenised,
  type TokeniseRequest,
  type VaultClient,
  type VaultContract,
} from './vault.js';
