import { alpha } from '../../../services/alpha/src/index.js'; // allowed: a module's entry point
import { secret } from '../../../services/beta/src/domain/secret.js'; // VIOLATION host-into-module-internals

export const seed = alpha + secret;
