import { runAlone } from '@kalakar/contracts';
import { IDENTITY } from './module.js';

// Identity alone, outside the seed host (plan §B1.5).
await runAlone(IDENTITY);
