import type { PrivacyDesk, VaultContract } from '@kalakar/privacy';
import { contract } from './registry.js';

/** SVC-20. A service asks it through `vaultClient` (packages/privacy), as itself. */
export const VAULT = contract<VaultContract>('privacy-vault.vault');

/** SVC-20's guarded commands, for the consoles. */
export const PRIVACY_DESK = contract<PrivacyDesk>('privacy-vault.desk');
