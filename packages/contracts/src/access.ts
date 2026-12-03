import type { AccessContract } from '@kalakar/permissions';
import { contract } from './registry.js';

/** SVC-01: what a person may do, asked on every guarded path. */
export const ACCESS = contract<AccessContract>('identity.access');
