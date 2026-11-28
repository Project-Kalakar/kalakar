import { beta } from '../../beta/src/index.js'; // VIOLATION service-to-other-service
import { price } from '../../../engines/pricing/src/index.js'; // VIOLATION service-to-engine
import { mint } from '../../../packages/ids/src/index.js'; // allowed: a package
import { own } from './domain/own.js'; // allowed: its own folder

export const alpha = beta + price + mint + own;
