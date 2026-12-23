import {
  ACCESS,
  ORDER_FIGURES,
  RECOVERY_REPORT,
  PROVENANCE_SAMPLE,
  LEDGER_DESK,
  PAYMENT_FAILURES,
  DELIVERY_REPORT,
  SUPPLY_FIGURES,
  PIPELINE,
  STUCK_ORDERS,
  STUCK_PAYOUTS,
  PAYOUT_ENGINE,
  type ContractResolver,
  type StuckProcess,
} from '@kalakar/contracts';
import { fromMinor, INR, toWire } from '@kalakar/money';
import { authorise } from '@kalakar/permissions';
import { operation, staffCaller } from './operation.js';

export function lastMonth(at: Date) {
  const local = new Date(at.getTime() + 330 * 60000);
  const day = (offset: number) =>
    new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + offset, 1))
      .toISOString()
      .slice(0, 10);
  return { start: day(-1), end: day(0) };
}

const processOut = (engine: string) => (p: StuckProcess) => ({
  engine,
  saga: p.saga,
  step: p.step,
  deadline: p.deadline?.toISOString() ?? null,
  exception: p.exception,
});

export function monitoring(contracts: ContractResolver) {
  return operation('businessMonitor', async (_input, _request, person) => {
    const caller = staffCaller(person);
    const { context } = await authorise(contracts.resolve(ACCESS), {
      caller,
      permission: 'system.audit.view',
    });
    const at = new Date();
    const month = lastMonth(at);
    const [orders, supply, pipeline, fulfilment, transfers, due] = await Promise.all([
      contracts.resolve(ORDER_FIGURES).read(caller, month),
      contracts.resolve(SUPPLY_FIGURES).read(caller, month),
      contracts.resolve(PIPELINE).read(caller),
      contracts.resolve(STUCK_ORDERS).read(caller),
      contracts.resolve(STUCK_PAYOUTS).read(caller),
      contracts.resolve(PAYOUT_ENGINE).dueSoon(caller),
    ]);
    const { totalMinor, ...counts } = orders;
    const n = BigInt(orders.paid);
    const averageMinor = n === 0n ? null : toWire(fromMinor((totalMinor + n / 2n) / n, INR)).minor;
    return {
      body: {
        at: at.toISOString(),
        month: month.start,
        synthetic: context.isSynthetic,
        orders: { ...counts, averageMinor },
        supply,
        pipeline: pipeline === null ? null : [...pipeline],
        stuck: [...fulfilment.map(processOut('Order')), ...transfers.map(processOut('Payout'))],
        due: due.map(({ saga, dueAt, overdue, step }) => ({
          saga,
          dueAt: dueAt.toISOString(),
          overdue,
          step,
        })),
      },
    };
  });
}

export function deliveryMonitor(contracts: ContractResolver) {
  return operation('deliveryMonitor', async (_input, _request, person) => {
    const caller = staffCaller(person);
    const { context } = await authorise(contracts.resolve(ACCESS), {
      caller,
      permission: 'system.audit.view',
    });
    const { at, observingSince, sources, hooks } = await contracts
      .resolve(DELIVERY_REPORT)
      .read(caller);
    const payments = await contracts.resolve(PAYMENT_FAILURES).read(caller, at);
    return {
      body: {
        synthetic: context.isSynthetic,
        at: at.toISOString(),
        observingSince: observingSince.toISOString(),
        sources,
        hooks,
        payments,
      },
    };
  });
}

/** Most recent scheduled start, in India time. */
export function lastDue(at: Date, hour: number, minute: number) {
  const offset = (330 - hour * 60 - minute) * 60000;
  const day = new Date(at.getTime() + offset).toISOString().slice(0, 10);
  return { day, instant: new Date(Date.parse(day) - offset) };
}
export function recoveryMonitor(contracts: ContractResolver) {
  return operation('recoveryMonitor', async (_input, _request, person) => {
    const caller = staffCaller(person);
    const { context } = await authorise(contracts.resolve(ACCESS), {
      caller,
      permission: 'system.audit.view',
    });
    const [report, [latest], daily] = await Promise.all([
      contracts.resolve(RECOVERY_REPORT).read(caller),
      contracts.resolve(LEDGER_DESK).trialBalances(caller),
      contracts.resolve(PROVENANCE_SAMPLE).read(caller),
    ]);
    const at = new Date(report.at);
    return {
      body: {
        ...report,
        synthetic: context.isSynthetic,
        balance:
          latest === undefined
            ? null
            : {
                businessDate: latest.businessDate,
                ranAt: latest.ranAt.toISOString(),
                balanced: latest.balanced,
                chainVerified: latest.chainVerified,
                dueDay: lastDue(at, 0, 30).day,
              },
        sample:
          daily === null
            ? null
            : {
                completedAt: daily.completedAt.toISOString(),
                breaks: daily.breaks,
                late: daily.completedAt < lastDue(at, 3, 45).instant,
              },
      },
    };
  });
}
