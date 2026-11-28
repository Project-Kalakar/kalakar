import { beta } from '../../../services/beta/src/index.js'; // VIOLATION app-to-backend
import { admin } from '../../admin/src/main.js'; // VIOLATION app-to-other-app
import { paise } from '../../../packages/money/src/index.js'; // allowed: a package

export const web = beta + admin + paise;
