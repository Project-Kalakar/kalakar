import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { call, type Session } from './api.js';
import { paiseOf, rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

import './payouts.css';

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
  const [attempt] = useState(uuidV7);
  const start = step(() => call('startPayout', { payout: payout.payout, attempt }));
  const paid = step((data) =>
    call('recordPaid', {
      payout: payout.payout,
      attemptNo: payout.attempts,
      bankReference: value(data, 'reference'),
    }),
  );
  const failed = step((data) =>
    call('recordFailed', {
      payout: payout.payout,
      attemptNo: payout.attempts,
      failure: value(data, 'failure') as (typeof FAILURES)[number][0],
    }),
  );
  const permitted = session.permissions.includes('payout.release');
  const busy = approve.busy || start.busy || paid.busy || failed.busy;
  const approvedByMe = payout.approvedBy === session.userRef;
  return (
    <li className="pay-row" data-state={payout.state}>
      <Cell label="Artisan">
        <code>{payout.artisan}</code>
        <code>{payout.piece}</code>
      </Cell>
      <Cell label="Amount">
        <strong>{rupees(payout.amountMinor)}</strong>
      </Cell>
      <Cell label="Due (IST)">{payout.dueOn}</Cell>
      <Cell label="State">
        <Status value={payout.state} />
        {payout.reasonCode && <code>{payout.reasonCode}</code>}
        <details>
          <summary>Transfer details</summary>
          <code>{payout.payout}</code>
          <code>{payout.order}</code>
          Delivered {formatDateTime(payout.deliveredAt)} · {quantity(payout.attempts, 'attempt')}
        </details>
      </Cell>
      <Cell label="Actions">
        {permitted && (
          <>
            {payout.state === 'scheduled' && (
              <form onSubmit={approve.submit} aria-label={`Approve ${label}`}>
                {approve.feedback && <Notice error>{approve.feedback}</Notice>}
                <Button type="submit" variant="secondary" disabled={busy}>
                  Approve
                </Button>
              </form>
            )}
            {(payout.state === 'approved' || payout.state === 'failed') &&
              (approvedByMe ? (
                <span className="text-xs">
                  You approved this payout. A different founder must pay it.
                </span>
              ) : (
                <form onSubmit={start.submit} aria-label={`Start paying ${label}`}>
                  {start.feedback && <Notice error>{start.feedback}</Notice>}
                  <Button type="submit" variant="secondary" disabled={busy}>
                    I am paying this one now
                  </Button>
                </form>
              ))}
            {payout.state === 'releasing' && approvedByMe && (
              <span>You approved this payout. A different founder must record the result.</span>
            )}
            {payout.state === 'releasing' && !approvedByMe && (
              <div className="flex flex-wrap items-end gap-3">
                <form
                  onSubmit={paid.submit}
                  className="flex flex-wrap items-end gap-2"
                  aria-label={`Record ${label} paid`}
                >
                  {paid.feedback && <Notice error>{paid.feedback}</Notice>}
                  <Field
                    maxLength={40}
                    name="reference"
                    label="The bank’s reference"
                    required
                    minLength={4}
                  />
                  <Button type="submit" disabled={busy}>
                    Paid
                  </Button>
                </form>
                <form
                  onSubmit={failed.submit}
                  className="flex flex-wrap items-end gap-2"
                  aria-label={`Record ${label} failed`}
                >
                  {failed.feedback && <Notice error>{failed.feedback}</Notice>}
                  <Select name="failure" label="Why it failed" required defaultValue="">
                    <option value="" disabled>
                      Choose a reason
                    </option>
                    {FAILURES.map(([code, words]) => (
                      <option key={code} value={code}>
                        {words}
                      </option>
                    ))}
                  </Select>
                  <Button type="submit" variant="secondary" disabled={busy}>
                    It failed
                  </Button>
                </form>
              </div>
            )}
          </>
        )}
      </Cell>
    </li>
  );
}

function Reserve({
  canAdjust,
  reserve,
  stepUp,
  onChanged,
}: {
  readonly canAdjust: boolean;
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
        Holds {rupees(reserve.balanceMinor)}. Due in the next fourteen days{' '}
        {rupees(reserve.dueMinor)}
        {reserve.coverageBp !== null && ` (covers ${String(reserve.coverageBp / 100)} per cent)`}.
      </p>
      {move.feedback !== undefined && <Notice error>{move.feedback}</Notice>}
      {canAdjust && (
        <form
          key={movement}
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
      )}
      {reserve.movements.length > 0 && (
        <ul className="grid gap-1 text-xs">
          {reserve.movements.map((one) => (
            <li key={one.movement}>
              {formatDateTime(one.at)} · {one.direction === 'fund' ? 'in' : 'out'}{' '}
              {rupees(one.amountMinor)}, {labelOf(one.reason)}
              {one.payout !== null && ` (${one.payout})`}, leaving {rupees(one.balanceAfterMinor)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-label={label}>
      <div>
        <span className="sr-only">{label}</span>
        {children}
      </div>
    </div>
  );
}
function Status({ value }: { value: string }) {
  return (
    <span className="pay-status" data-state={value}>
      {labelOf(value)}
    </span>
  );
}
function Sheet({
  name,
  columns,
  children,
}: {
  name: string;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <div className="pay-sheet">
      <div aria-hidden className="pay-row pay-head">
        {columns.map((col) => (
          <span key={col}>{col}</span>
        ))}
      </div>
      <ul aria-label={name}>{children}</ul>
    </div>
  );
}
const loadBooks = async (canSeeReserve: boolean) => {
  const [payouts, dueSoon, balances, reserve, proofs, accounts] = await Promise.all([
    call('openPayouts', null),
    call('payoutsDueSoon', null),
    call('makerBalances', null),
    canSeeReserve ? call('reserve', null) : null,
    call('trialBalances', null),
    call('ledgerAccounts', null),
  ]);
  return { payouts, dueSoon, balances, reserve, proofs, accounts };
};
type Books = Awaited<ReturnType<typeof loadBooks>>;
interface Props {
  session: Session;
  stepUp: () => void;
}
const names = {
  due: 'Due within 48 hours',
  balances: 'Balances',
  manual: 'Record a manual payout',
  reserve: 'Reserve',
  trial: 'Daily trial balance',
};
type Tab = keyof typeof names;
const allTabs: Tab[] = ['due', 'balances', 'manual', 'reserve', 'trial'];
const indexPayouts = (payouts: readonly Payout[]) =>
  new Map(payouts.map((row) => [row.order + '/' + row.piece, row]));
function quantity(n: number, noun: string) {
  return String(n) + ' ' + noun + (n === 1 ? '' : 's');
}

function Summary({ books }: { books: Books }) {
  const { dueSoon, payouts, balances } = books;
  // The engine and the ledger advance independently. An unmatched item is never ₹0.
  const byPiece = indexPayouts(payouts);
  const due = dueSoon.map((row) => byPiece.get(row.order + '/' + row.piece));
  const amount = due.reduce<bigint | null>(
    (sum, row) => (sum === null || !row ? null : sum + BigInt(row.amountMinor)),
    0n,
  );
  const owed = balances.reduce((sum, row) => sum + BigInt(row.owedMinor), 0n);
  const paid = balances.reduce((sum, row) => sum + BigInt(row.monthPaidMinor), 0n);
  const count = balances.reduce((sum, row) => sum + row.monthCount, 0);
  const late = dueSoon.filter((row) => row.overdue).length;
  return (
    <dl className="pay-totals">
      <div>
        <dt>Due within 48 hours</dt>
        <dd>{amount === null ? 'Unavailable' : rupees(String(amount))}</dd>
        <dd>
          {amount === null ? (
            'A matching open payout is missing.'
          ) : (
            <>
              {quantity(dueSoon.length, 'payout')} · {late} overdue
            </>
          )}
        </dd>
      </div>
      <div>
        <dt>Owed to artisans</dt>
        <dd>{rupees(String(owed))}</dd>
        <dd>
          {quantity(balances.filter((row) => BigInt(row.owedMinor) > 0n).length, 'artisan')} owed
        </dd>
      </div>
      <div>
        <dt>Paid this month</dt>
        <dd>{rupees(String(paid))}</dd>
        <dd>{quantity(count, 'payment')} · India time</dd>
      </div>
      <div>
        <dt>Late payouts</dt>
        <dd data-late={late > 0}>{late}</dd>
        <dd>Past the payment deadline</dd>
      </div>
    </dl>
  );
}
function Due({ books, choose }: { books: Books; choose: (ref: string) => void }) {
  if (!books.dueSoon.length)
    return <Notice>No payout is due in the next 48 hours, and none is late.</Notice>;
  const byPiece = indexPayouts(books.payouts);
  return (
    <Sheet name="Due payouts" columns={['Artisan', 'Amount', 'Due (IST)', 'State', 'Actions']}>
      {books.dueSoon.map((row) => {
        const payout = byPiece.get(row.order + '/' + row.piece);
        return (
          <li className="pay-row" key={row.saga} data-state={payout?.state}>
            <Cell label="Artisan">
              <code>{payout?.artisan ?? 'Awaiting ledger'}</code>
              <code>{row.piece}</code>
              <code>{row.order}</code>
            </Cell>
            <Cell label="Amount">{payout ? rupees(payout.amountMinor) : 'Unavailable'}</Cell>
            <Cell label="Due (IST)">
              <time dateTime={row.dueAt}>{formatDateTime(row.dueAt)}</time>
              {row.overdue && <Status value="overdue" />}
            </Cell>
            <Cell label="State">
              {payout && <Status value={payout.state} />}
              <p>{labelOf(row.step)}</p>
              {row.reason && <code>{row.reason}</code>}
              {payout?.reasonCode && payout.reasonCode !== row.reason && (
                <code>{payout.reasonCode}</code>
              )}
              {row.openExceptions > 0 && <p>Open exceptions · {row.openExceptions}</p>}
            </Cell>
            <Cell label="Actions">
              {payout && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    choose(payout.payout);
                  }}
                >
                  View payout
                </Button>
              )}
            </Cell>
          </li>
        );
      })}
    </Sheet>
  );
}

function Trial({ books }: { books: Books }) {
  return (
    <>
      <h2>Daily trial balance</h2>
      {!books.proofs.length ? (
        <Notice>The books have not been proved yet. The check runs at 00:30 IST every day.</Notice>
      ) : (
        <ul aria-label="Daily checks" className="grid gap-2">
          {books.proofs.map((run) => {
            const balanced =
              run.balanced && run.chainVerified && run.debitMinor === run.creditMinor;
            return (
              <li key={run.businessDate} className="pay-proof" data-broken={!balanced}>
                <strong>
                  {run.businessDate} · {balanced ? 'Balanced' : 'Unbalanced'}
                </strong>
                <p>
                  Debits {rupees(run.debitMinor)} · Credits {rupees(run.creditMinor)}
                </p>
                <p>
                  {run.chainVerified
                    ? 'Every posting is in its chain.'
                    : 'The posting chain is broken.'}
                </p>
                <time dateTime={run.ranAt}>{formatDateTime(run.ranAt)}</time>
              </li>
            );
          })}
        </ul>
      )}
      <h2>Current account totals</h2>
      {books.accounts.length === 0 ? (
        <Notice>No accounts found.</Notice>
      ) : (
        <Sheet name="Chart of accounts" columns={['Account', 'Type', 'Debit', 'Credit']}>
          {books.accounts.map((row) => (
            <li key={row.code} className="pay-row">
              <Cell label="Account">
                <code>{row.code}</code>
                {row.name}
              </Cell>
              <Cell label="Type">{labelOf(row.type)}</Cell>
              <Cell label="Debit">{rupees(row.debitMinor)}</Cell>
              <Cell label="Credit">{rupees(row.creditMinor)}</Cell>
            </li>
          ))}
        </Sheet>
      )}
    </>
  );
}

export function PayoutsScreen({ session, stepUp }: Props) {
  const canSeeReserve = session.permissions.includes('payout.reserve.view');
  const tabs = allTabs.filter((key) => key !== 'reserve' || canSeeReserve);
  const load = useCallback(() => loadBooks(canSeeReserve), [canSeeReserve]);
  const all = usePanel(load);
  // Disable the old forms immediately after a successful submission. The
  // operation may have succeeded even if fetching the new balances fails.
  const [submitted, setSubmitted] = useState<Books>();
  const changed = () => {
    if (all.result.kind === 'ready') setSubmitted(all.result.data);
    all.reload();
  };
  const [tab, select] = useState<Tab>('due');
  const [focused, focus] = useState<string>();
  const change = (key: Tab) => {
    select(key);
    focus(undefined);
  };
  return (
    <section className="pay-page" aria-labelledby="pay-title">
      <header>
        <div className="grid gap-2">
          <span className="kicker">Money</span>
          <h1 id="pay-title">Payouts and ledger</h1>
        </div>
        <p>Artisans are due payment by 11:00 IST on the seventh day after delivery.</p>
      </header>
      <PanelResult
        data={all.result}
        retry={all.reload}
        render={(books) => {
          if (submitted === books)
            return <p aria-busy="true">Change recorded. Refreshing the ledger…</p>;
          const { payouts, dueSoon, balances, reserve } = books;
          const rows = focused ? payouts.filter((row) => row.payout === focused) : payouts;
          const counts = {
            due: dueSoon.length,
            balances: balances.length,
            manual: payouts.length,
            reserve: null,
            trial: null,
          };
          return (
            <>
              <Summary books={books} />
              <div role="tablist" className="desk-tabs" aria-label="Payouts and ledger">
                {tabs.map((key, index) => (
                  <button
                    type="button"
                    key={key}
                    id={'money-' + key}
                    role="tab"
                    aria-selected={tab === key}
                    aria-controls={'money-panel-' + key}
                    tabIndex={tab === key ? 0 : -1}
                    onClick={() => {
                      change(key);
                    }}
                    onKeyDown={(e) => {
                      const i =
                        e.key === 'Home'
                          ? 0
                          : e.key === 'End'
                            ? tabs.length - 1
                            : e.key === 'ArrowRight'
                              ? index + 1
                              : e.key === 'ArrowLeft'
                                ? index - 1
                                : null;
                      if (i === null) return;
                      e.preventDefault();
                      const next = tabs[(i + tabs.length) % tabs.length];
                      if (next) {
                        change(next);
                        document.getElementById('money-' + next)?.focus();
                      }
                    }}
                  >
                    {names[key]}
                    {counts[key] !== null && <span>{counts[key]}</span>}
                  </button>
                ))}
              </div>
              {tabs.map((key) => (
                <div
                  key={key}
                  role="tabpanel"
                  id={'money-panel-' + key}
                  aria-labelledby={'money-' + key}
                  hidden={tab !== key}
                >
                  {tab === key && (
                    <div className="pay-content" data-view={key}>
                      {key === 'due' && (
                        <>
                          {!payouts.length &&
                            !dueSoon.length &&
                            balances.every((row) => row.owedMinor === '0') && (
                              <Notice>Nothing is owed to any maker now.</Notice>
                            )}
                          <Due
                            books={books}
                            choose={(ref) => {
                              focus(ref);
                              select('manual');
                              document.getElementById('money-manual')?.focus();
                            }}
                          />
                        </>
                      )}
                      {key === 'balances' &&
                        (balances.length === 0 ? (
                          <Notice>No artisan accounts yet.</Notice>
                        ) : (
                          <Sheet
                            name="Artisan balances"
                            columns={[
                              'Artisan',
                              'Owed',
                              'Advances',
                              'Paid this month',
                              'Paid to date',
                            ]}
                          >
                            {balances.map((row) => (
                              <li key={row.artisan} className="pay-row">
                                <Cell label="Artisan">
                                  <code>{row.artisan}</code>
                                </Cell>
                                <Cell label="Owed">{rupees(row.owedMinor)}</Cell>
                                <Cell label="Advances">{rupees(row.advancesMinor)}</Cell>
                                <Cell label="Paid this month">{rupees(row.monthPaidMinor)}</Cell>
                                <Cell label="Paid to date">{rupees(row.paidMinor)}</Cell>
                              </li>
                            ))}
                          </Sheet>
                        ))}
                      {key === 'manual' && (
                        <>
                          <p>
                            One person approves. A different person pays at the bank and records the
                            result here. Check the bank before retrying any transfer.
                          </p>
                          {focused && (
                            <div>
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  focus(undefined);
                                }}
                              >
                                Show all open payouts
                              </Button>
                            </div>
                          )}
                          {payouts.length === 500 && (
                            <Notice>Showing the first 500 open payouts in due order.</Notice>
                          )}
                          {rows.length === 0 ? (
                            <Notice>
                              {focused
                                ? 'This payout has left the open queue.'
                                : balances.every((row) => row.owedMinor === '0')
                                  ? 'Nothing is owed to any maker now.'
                                  : 'No open payout found. Check the balances.'}
                            </Notice>
                          ) : (
                            <Sheet
                              name="Open payouts"
                              columns={['Artisan', 'Amount', 'Due (IST)', 'State', 'Actions']}
                            >
                              {rows.map((payout) => (
                                <PayoutRow
                                  key={
                                    payout.payout +
                                    '-' +
                                    payout.state +
                                    '-' +
                                    String(payout.attempts)
                                  }
                                  payout={payout}
                                  session={session}
                                  stepUp={stepUp}
                                  onChanged={changed}
                                />
                              ))}
                            </Sheet>
                          )}
                        </>
                      )}
                      {key === 'reserve' && reserve && (
                        <Reserve
                          canAdjust={session.permissions.includes('payout.reserve.adjust')}
                          reserve={reserve}
                          stepUp={stepUp}
                          onChanged={changed}
                        />
                      )}
                      {key === 'trial' && <Trial books={books} />}
                    </div>
                  )}
                </div>
              ))}
            </>
          );
        }}
      />
    </section>
  );
}
