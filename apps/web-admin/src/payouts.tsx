import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { paiseOf, rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// Paying makers (decision 0083): what is owed, paid by hand from the bank by two founders, the reserve
// it is paid from, and the daily proof that the books add up.
type Payout = AdminOutput<'openPayouts'>[number];
const FAILURES = [
  ['bad_beneficiary', 'The bank details are wrong'],
  ['rail_declined', 'The bank refused it'],
  ['rail_unavailable', 'The bank could not be reached'],
  ['insufficient_float', 'Not enough in the account'],
  ['compliance_hold', 'Held by the bank for checks'],
] as const;

function PayoutRow({
  payout,
  session,
  stepUp,
  onChanged,
}: {
  readonly payout: Payout;
  readonly session: Session;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const label = `${payout.payout} for ${payout.piece}`;
  const step = (work: (data: FormData) => Promise<unknown>) =>
    useForm(async (data) => {
      await work(data);
      onChanged();
    }, stepUp);
  const approve = step(() => call('approvePayout', { payout: payout.payout }));
  const start = step(() => call('startPayout', { payout: payout.payout, attempt: uuidV7() }));
  const paid = step((data) =>
    call('recordPaid', { payout: payout.payout, bankReference: value(data, 'reference') }),
  );
  const failed = step((data) =>
    call('recordFailed', {
      payout: payout.payout,
      failure: value(data, 'failure') as (typeof FAILURES)[number][0],
    }),
  );
  const feedback = approve.feedback ?? start.feedback ?? paid.feedback ?? failed.feedback;
  const approvedByMe = payout.approvedBy === session.userRef;
  return (
    <li className="grid gap-2 border-b pb-3 text-sm">
      <span>
        <span className="font-mono text-xs">{payout.payout}</span> · {rupees(payout.amountMinor)} to{' '}
        <span className="font-mono text-xs">{payout.artisan}</span> for{' '}
        <span className="font-mono text-xs">{payout.piece}</span> · due {payout.dueOn} ·{' '}
        {labelOf(payout.state)}
        {payout.reasonCode !== null && ` (${payout.reasonCode})`}
      </span>
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      {payout.state === 'scheduled' && (
        <form onSubmit={approve.submit} aria-label={`Approve ${label}`}>
          <Button type="submit" variant="secondary" disabled={approve.busy}>
            Approve
          </Button>
        </form>
      )}
      {(payout.state === 'approved' || payout.state === 'failed') &&
        (approvedByMe ? (
          <span className="text-xs">You approved it: the other founder pays it.</span>
        ) : (
          <form onSubmit={start.submit} aria-label={`Start paying ${label}`}>
            <Button type="submit" variant="secondary" disabled={start.busy}>
              I am paying this one now
            </Button>
          </form>
        ))}
      {payout.state === 'releasing' && !approvedByMe && (
        <div className="flex flex-wrap items-end gap-3">
          <form
            onSubmit={paid.submit}
            className="flex flex-wrap items-end gap-2"
            aria-label={`Record ${label} paid`}
          >
            <Field name="reference" label="The bank’s reference" required minLength={4} />
            <Button type="submit" disabled={paid.busy}>
              Paid
            </Button>
          </form>
          <form
            onSubmit={failed.submit}
            className="flex flex-wrap items-end gap-2"
            aria-label={`Record ${label} failed`}
          >
            <Select name="failure" label="Why it failed" required>
              {FAILURES.map(([code, words]) => (
                <option key={code} value={code}>
                  {words}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="secondary" disabled={failed.busy}>
              It failed
            </Button>
          </form>
        </div>
      )}
    </li>
  );
}

function Reserve({
  reserve,
  stepUp,
  onChanged,
}: {
  readonly reserve: AdminOutput<'reserve'>;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [movement, setMovement] = useState(uuidV7);
  const move = useForm(async (data) => {
    const paise = paiseOf(value(data, 'rupees'));
    if (paise === null) throw new Error('Enter the amount in rupees.');
    await call('moveReserve', {
      movement,
      direction: value(data, 'direction') === 'release' ? 'release' : 'fund',
      amountMinor: paise,
      reason: value(data, 'reason') === 'opening_balance' ? 'opening_balance' : 'correction',
    });
    setMovement(uuidV7());
    onChanged();
  }, stepUp);
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="reserve-heading">
      <h2 id="reserve-heading" className="font-semibold">
        The payout reserve
      </h2>
      <p className="text-sm" aria-label="Reserve balance">
        Holds {rupees(reserve.balanceMinor)}; due in the next fourteen days{' '}
        {rupees(reserve.dueMinor)}
        {reserve.coverageBp !== null &&
          ` (covers ${(reserve.coverageBp / 100).toFixed(0)} per cent)`}
        .
      </p>
      {move.feedback !== undefined && <Notice error>{move.feedback}</Notice>}
      <form
        onSubmit={move.submit}
        className="flex flex-wrap items-end gap-2"
        aria-label="Record money moved at the bank"
      >
        <Select name="direction" label="Moved" required>
          <option value="fund">into the reserve</option>
          <option value="release">out of the reserve</option>
        </Select>
        <Field name="rupees" label="Amount (₹)" required inputMode="decimal" />
        <Select name="reason" label="Because" required>
          <option value="correction">a correction</option>
          <option value="opening_balance">its opening balance</option>
        </Select>
        <Button type="submit" variant="secondary" disabled={move.busy}>
          Record it
        </Button>
      </form>
      {reserve.movements.length > 0 && (
        <ul className="grid gap-1 text-xs">
          {reserve.movements.map((one) => (
            <li key={one.movement}>
              {formatDateTime(one.at)}: {one.direction === 'fund' ? 'in' : 'out'}{' '}
              {rupees(one.amountMinor)}, {labelOf(one.reason)}
              {one.payout !== null && ` (${one.payout})`}, leaving {rupees(one.balanceAfterMinor)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The Payouts section of the console. */
export function PayoutsScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const changed = () => {
    setRevision((n) => n + 1);
  };
  const load = useCallback(async () => {
    const [payouts, dueSoon, reserve, proofs] = await Promise.all([
      call('openPayouts', null),
      call('payoutsDueSoon', null),
      call('reserve', null),
      call('trialBalances', null),
    ]);
    return { payouts, dueSoon, reserve, proofs };
  }, [revision]);
  const all = usePanel(load);
  return (
    <PanelResult
      data={all.result}
      retry={all.reload}
      render={({ payouts, dueSoon, reserve, proofs }) => (
        <div className="grid gap-4">
          <p className="max-w-3xl text-sm">
            A maker is paid for each piece on the seventh day after it reached its buyer. One
            founder approves a payout; the other pays it from the bank and records the bank’s
            reference.
          </p>
          <section className="auth-panel grid gap-3 p-5" aria-labelledby="payouts-heading">
            <h2 id="payouts-heading" className="font-semibold">
              Payouts to make
            </h2>
            {payouts.length === 0 ? (
              <Notice>Nothing is owed to any maker now.</Notice>
            ) : (
              <ul className="grid gap-3">
                {payouts.map((payout) => (
                  <PayoutRow
                    key={payout.payout}
                    payout={payout}
                    session={session}
                    stepUp={stepUp}
                    onChanged={changed}
                  />
                ))}
              </ul>
            )}
          </section>
          <section className="auth-panel grid gap-3 p-5" aria-labelledby="due-soon-heading">
            <h2 id="due-soon-heading" className="font-semibold">
              Due within 48 hours
            </h2>
            <p className="text-sm">
              The payout engine follows each piece from its delivery to its payment. The seven days
              end at 11:00 in India on the due day.
            </p>
            {dueSoon.length === 0 ? (
              <Notice>No payout is due in the next 48 hours, and none is late.</Notice>
            ) : (
              <ul className="grid gap-1 text-sm">
                {dueSoon.map((one) => (
                  <li key={one.saga}>
                    <span className="font-mono text-xs">{one.piece}</span> of{' '}
                    <span className="font-mono text-xs">{one.order}</span> · due{' '}
                    {formatDateTime(one.dueAt)}
                    {one.overdue ? ' · LATE' : ''} · {labelOf(one.step)}
                    {one.reason !== null && ` (${one.reason})`}
                    {one.openExceptions > 0 &&
                      ` · ${one.openExceptions.toString()} for a person to resolve`}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Reserve reserve={reserve} stepUp={stepUp} onChanged={changed} />
          <section className="auth-panel grid gap-3 p-5" aria-labelledby="proof-heading">
            <h2 id="proof-heading" className="font-semibold">
              The daily trial balance
            </h2>
            {proofs.length === 0 ? (
              <Notice>The books have not been proved yet: it runs at 00:30 every day.</Notice>
            ) : (
              <ul className="grid gap-1 text-sm">
                {proofs.map((run) => (
                  <li key={run.businessDate}>
                    {run.businessDate}: {run.balanced ? 'balanced' : 'NOT BALANCED'}, debits{' '}
                    {rupees(run.debitMinor)}, credits {rupees(run.creditMinor)},{' '}
                    {run.chainVerified ? 'every posting in its chain' : 'the chain is broken'}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    />
  );
}
