import { seed } from '../../../hosts/seed/src/main.js'; // VIOLATION into-host
import { web } from '../../../apps/web/src/main.js'; // VIOLATION into-app
import { gone } from './missing.js'; // VIOLATION unresolvable-import

export const gamma = seed + web + gone;
