import { runAlone } from '@kalakar/contracts';
import { PRIVACY_VAULT } from './module.js';

// The vault alone, outside the seed host (plan §B1.5).
await runAlone(PRIVACY_VAULT);
