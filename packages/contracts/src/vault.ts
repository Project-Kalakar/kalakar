import type { VaultContract } from '@kalakar/privacy';
import { contract } from './registry.js';

/** SVC-20. A service asks it through `vaultClient` (packages/privacy), as itself. */
export const VAULT = contract<VaultContract>('privacy-vault.vault');
