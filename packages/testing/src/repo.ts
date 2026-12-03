import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root, from packages/testing/src (or dist). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
