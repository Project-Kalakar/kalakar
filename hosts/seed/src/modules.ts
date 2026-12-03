import type { KalakarModule } from '@kalakar/contracts';

/**
 * Every built service and engine, in the order they start. A test checks that a service or engine
 * folder with code is listed here. The gateway is not a module: it is the host's HTTP edge.
 *
 * None is built at stage 0.
 */
export const MODULES: readonly KalakarModule[] = [];
