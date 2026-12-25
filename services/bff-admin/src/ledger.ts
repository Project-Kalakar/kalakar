import {
  LEDGER_DESK,
  PAYOUT_ENGINE,
  PIECE_DESK,
  type ContractResolver,
  type PayoutView,
  type ReserveView,
} from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';
import { pieceOut } from './piece.js';

// Paying makers (decision 0083): the console's side of SVC-13, money as decimal text.
const iso = (instant: Date): string => instant.toISOString();

const payoutOut = (payout: PayoutView) => ({
  ...payout,
  amountMinor: payout.amountMinor.toString(),
  deliveredAt: iso(payout.deliveredAt),
  paidAt: payout.paidAt === null ? null : iso(payout.paidAt),
});

const reserveOut = (reserve: ReserveView) => ({
  balanceMinor: reserve.balanceMinor.toString(),
  dueMinor: reserve.dueMinor.toString(),
  coverageBp: reserve.coverageBp,
  movements: reserve.movements.map((one) => ({
    ...one,
    amountMinor: one.amountMinor.toString(),
    balanceAfterMinor: one.balanceAfterMinor.toString(),
    at: iso(one.at),
  })),
});

export function ledgerRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(LEDGER_DESK);
  return [
    operation('agreePayout', async ({ piece }, _request, caller) => ({
      body: pieceOut(await contracts.resolve(PIECE_DESK).agreePayout(staffCaller(caller), piece)),
    })),
    operation('makerBalances', async (_input, _request, caller) => ({
      body: (await desk().makerBalances(staffCaller(caller))).map((row) => ({
        artisan: row.artisan,
        owedMinor: row.owedMinor.toString(),
        advancesMinor: row.advancesMinor.toString(),
        paidMinor: row.paidMinor.toString(),
        monthPaidMinor: row.monthPaidMinor.toString(),
        monthCount: row.monthCount,
      })),
    })),
    operation('openPayouts', async (_input, _request, caller) => ({
      body: (await desk().openPayouts(staffCaller(caller))).map(payoutOut),
    })),
    operation('payoutsDueSoon', async (_input, _request, caller) => ({
      body: (await contracts.resolve(PAYOUT_ENGINE).dueSoon(staffCaller(caller))).map((one) => ({
        ...one,
        dueAt: iso(one.dueAt),
      })),
    })),
    operation('approvePayout', async ({ payout }, _request, caller) => ({
      body: payoutOut(await desk().approvePayout(staffCaller(caller), payout)),
    })),
    operation('startPayout', async (input, _request, caller) => ({
      body: payoutOut(await desk().startPayout(staffCaller(caller), input)),
    })),
    operation('recordPaid', async (input, _request, caller) => ({
      body: payoutOut(await desk().recordPaid(staffCaller(caller), input)),
    })),
    operation('recordFailed', async (input, _request, caller) => ({
      body: payoutOut(await desk().recordFailed(staffCaller(caller), input)),
    })),
    operation('reserve', async (_input, _request, caller) => ({
      body: reserveOut(await desk().reserve(staffCaller(caller))),
    })),
    operation('moveReserve', async (input, _request, caller) => ({
      body: reserveOut(
        await desk().moveReserve(staffCaller(caller), {
          ...input,
          amountMinor: BigInt(input.amountMinor),
        }),
      ),
    })),
    operation('trialBalances', async (_input, _request, caller) => ({
      body: (await desk().trialBalances(staffCaller(caller))).map((run) => ({
        ...run,
        debitMinor: run.debitMinor.toString(),
        creditMinor: run.creditMinor.toString(),
        postings: run.postings.toString(),
        ranAt: iso(run.ranAt),
      })),
    })),
    operation('ledgerAccounts', async (_input, _request, caller) => ({
      body: (await desk().accounts(staffCaller(caller))).map((account) => ({
        ...account,
        debitMinor: account.debitMinor.toString(),
        creditMinor: account.creditMinor.toString(),
      })),
    })),
  ];
}
