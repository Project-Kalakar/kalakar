import type { PayoutEngineContract, PayoutSagaView } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { authorise } from '@kalakar/permissions';
import { SAGAS, SAGA_TYPE, nowOf, type PayoutEngineDeps } from './deps.js';
import { closeWindow } from './watch.js';

const HOUR_MS = 3_600_000;
/** Plan §B9, §B12: the monitoring page's "payouts due within 48 hours". */
const AHEAD_MS = 48 * HOUR_MS;
const EVER = new Date(0);

/**
 * The hourly run (plan §B9): every payout whose due time has come has its return window closed and
 * waits for the founders to pay it on the manual rail (decision 0083); any still unpaid after its due
 * time raises `payout.overdue`, each hour, until it is paid. Each saga is moved alone: one refusal is
 * reported and never stops the others.
 */
export async function releaseRun(deps: PayoutEngineDeps): Promise<void> {
  const at = nowOf(deps);
  const due = await SAGAS.dueWithin(deps.pool, SAGA_TYPE, EVER, new Date(at.getTime() + 1));
  let overdue = 0;
  for (const saga of due) {
    if (saga.deadlineAt < at) overdue += 1;
    if (saga.currentStep !== 'check_return_window') continue;
    try {
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        // Locked first, so a second run at the same time reads what the first one did.
        const current = await SAGAS.lock(tx, saga.sagaId);
        // Moved since it was listed: a payment or a failure closed the window itself.
        if (current?.currentStep !== 'check_return_window') return;
        await closeWindow(tx, current, at);
      });
    } catch (error) {
      deps.alarm('payout.window_not_closed', {
        saga: saga.sagaRef,
        error: error instanceof Error && 'code' in error ? String(error.code) : 'unexpected',
      });
    }
  }
  if (overdue > 0) deps.alarm('payout.overdue', { count: overdue });
}

/** The engine's own read, for the console (task 2.44). */
export function payoutEngine(deps: PayoutEngineDeps): PayoutEngineContract {
  return {
    async dueSoon(caller) {
      const authority = await authorise(deps.access(), { caller, permission: 'payout.view' });
      const at = nowOf(deps);
      const [due, exceptions] = await Promise.all([
        SAGAS.dueWithin(deps.pool, SAGA_TYPE, EVER, new Date(at.getTime() + AHEAD_MS)),
        SAGAS.exceptions(deps.pool),
      ]);
      const open = new Map<string, number>();
      for (const exception of exceptions) {
        open.set(exception.sagaRef, (open.get(exception.sagaRef) ?? 0) + 1);
      }
      return due
        .filter((saga) => saga.isSynthetic === authority.context.isSynthetic)
        .map((saga): PayoutSagaView => {
          const [order = '', piece = ''] = saga.businessKey.split(':');
          return {
            saga: saga.sagaRef,
            order,
            piece,
            status: saga.status,
            step: saga.currentStep,
            dueAt: saga.deadlineAt,
            overdue: saga.deadlineAt < at,
            reason: saga.statusReasonCode,
            openExceptions: open.get(saga.sagaRef) ?? 0,
          };
        });
    },
  };
}
