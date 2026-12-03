import { runAlone } from '@kalakar/contracts';
import { AUDIT } from './module.js';

// Audit alone, outside the seed host (plan §B1.5).
await runAlone(AUDIT);
