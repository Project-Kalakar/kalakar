import { beta } from '../../../services/beta/src/index.js'; // VIOLATION engine-to-service
import { other } from '../../payout/src/index.js'; // VIOLATION engine-to-other-engine

export const price = beta + other;
