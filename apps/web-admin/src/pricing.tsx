import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { call, type Session } from './api.js';
import { paiseOf, rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import './pricing.css';

type Page = AdminOutput<'pricingVersions'>;
type Row = Page['items'][number];
type Live = NonNullable<AdminOutput<'pricingBands'>['inForce']>;
type Craft = AdminOutput<'crafts'>[number];
type Quote = AdminOutput<'pricingQuote'>;
type Ticket = AdminOutput<'ownApprovals'>[number];
interface Desk {
  readonly session: Session;
  readonly stepUp: () => void;
  readonly now: number;
}
const approve = 'engine.rule_version.approve';
const nameOf = (crafts: readonly Craft[], key: string) =>
  crafts.find((c) => c.craft === key)?.name ?? key;
const times = (bp: number) => '×' + String(bp / 10000);
const titleOf = (name: string) => labelOf(name).replace(/^./, (c) => c.toUpperCase());
const className = (name?: string) => (name ? titleOf(name) : 'No class');

function Bands({ row }: { readonly row: Live | Row }) {
  return (
    <div className="pricing-table">
      <table aria-label={'Bands in version ' + String(row.versionNo)}>
        <thead>
          <tr>
            <th>Class</th>
            <th>Priced on</th>
            <th>Multiplier</th>
          </tr>
        </thead>
        <tbody>
          {row.bands.map((b) => (
            <tr key={b.class}>
              <th scope="row">{titleOf(b.class)}</th>
              <td>{titleOf(b.basis)}</td>
              <td>
                {times(b.minBp)} to {times(b.maxBp)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pricing-note">
        <strong>{rupees(row.floorMinor)} minimum</strong>
        <p>
          Pieces below this amount can only be bundled. For maker payouts, the lower end rounds up
          to a whole rupee and the upper end rounds down.
        </p>
      </div>
    </div>
  );
}

function MapList({
  row,
  crafts,
  compare,
}: {
  readonly row: Live | Row;
  readonly crafts: readonly Craft[];
  readonly compare: Live | null;
}) {
  const keys = Array.from(
    new Set([...Object.keys(row.craftBand), ...Object.keys(compare?.craftBand ?? {})]),
  ).sort();
  return (
    <div>
      <h3>Craft classes</h3>
      {keys.length === 0 ? (
        <p>No craft has a class in this version.</p>
      ) : (
        <dl className="pricing-map">
          {keys.map((k) => {
            const next = row.craftBand[k],
              prior = compare?.craftBand[k];
            return (
              <div key={k}>
                <dt>
                  {nameOf(crafts, k)}
                  {nameOf(crafts, k) !== k && <small>{k}</small>}
                </dt>
                <dd>
                  {compare && prior !== next && <span>From {className(prior)} to </span>}
                  <strong>{className(next)}</strong>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}

function Range({ live, crafts }: { readonly live: Live; readonly crafts: readonly Craft[] }) {
  const [quote, answer] = useState<Quote>();
  const [issue, explain] = useState('');
  const eligible = crafts.filter((c) =>
    live.bands.some((b) => b.class === live.craftBand[c.craft] && b.basis === 'artisan_payout'),
  );
  const form = useForm(async (data) => {
    answer(undefined);
    explain('');
    const payoutMinor = paiseOf(value(data, 'payout'));
    if (!payoutMinor || payoutMinor.length > 15) {
      explain('Enter a positive payout in rupees with up to two decimal places.');
      return;
    }
    const result = await call('pricingQuote', { craft: value(data, 'craft'), payoutMinor });
    if (result.ruleVersionId !== live.ruleVersionId || result.versionNo !== live.versionNo) {
      explain('The active version changed. Refresh pricing before trying again.');
      return;
    }
    answer(result);
  });
  const problem = form.feedback ?? issue;
  return (
    <form
      className="pricing-card"
      onSubmit={form.submit}
      onChange={() => {
        answer(undefined);
        explain('');
      }}
      aria-label="Try a price range"
    >
      <h2>Try a price range</h2>
      <p>Uses version {live.versionNo} in force. This does not set a price.</p>
      {eligible.length === 0 ? (
        <Notice>No craft with a maker payout band is available.</Notice>
      ) : (
        <>
          <Select label="Craft" name="craft" disabled={form.busy}>
            {eligible.map((c) => (
              <option key={c.craft} value={c.craft}>
                {c.name ?? c.craft}
              </option>
            ))}
          </Select>
          <Field
            label="Maker payout (₹)"
            required
            inputMode="decimal"
            name="payout"
            disabled={form.busy}
          />
          <div>
            <Button type="submit" disabled={form.busy}>
              Show the range
            </Button>
          </div>
        </>
      )}
      {problem && <Notice error>{problem}</Notice>}
      {quote && (
        <div className="pricing-note" role="status">
          <strong>{titleOf(quote.class)}</strong>
          {quote.belowFloor ? (
            <p>
              Bundle only. The range ends at {rupees(quote.maxMinor)}, below the{' '}
              {rupees(quote.floorMinor)} minimum.
            </p>
          ) : BigInt(quote.minMinor) > BigInt(quote.maxMinor) ? (
            <p>No whole rupee amount fits this band.</p>
          ) : (
            <p>
              {rupees(
                BigInt(quote.minMinor) > BigInt(quote.floorMinor)
                  ? quote.minMinor
                  : quote.floorMinor,
              )}{' '}
              to {rupees(quote.maxMinor)} for a single piece.
            </p>
          )}
        </div>
      )}
    </form>
  );
}

function Write({
  live,
  crafts,
  stepUp,
  asked,
}: {
  readonly live: Live;
  readonly crafts: readonly Craft[];
  readonly stepUp: () => void;
  readonly asked: () => void;
}) {
  const [open, show] = useState(false);
  const [draft] = useState(uuidV7);
  const [same, warn] = useState(false);
  const write = useForm(async (data) => {
    // Keep every mapping outside the visible catalogue unchanged.
    const mappings = new Map(Object.entries(live.craftBand));
    let changed = false;
    for (const { craft } of crafts) {
      const selected = value(data, craft);
      if ((live.craftBand[craft] ?? '') !== selected) changed = true;
      if (selected === '') mappings.delete(craft);
      else mappings.set(craft, selected);
    }
    warn(!changed);
    if (!changed) return;
    await call('writePricingBands', {
      draft,
      basedOn: live.ruleVersionId,
      craftBand: Object.fromEntries(mappings),
      justification: value(data, 'why').trim(),
    });
    asked();
  }, stepUp);
  return (
    <section className="pricing-card">
      <h2>Propose craft classes</h2>
      <p>
        Start with version {live.versionNo}. Only the craft classes can change. Another person
        approves before you put the map in force.
      </p>
      {crafts.length === 0 ? (
        <Notice>There are no visible crafts to classify.</Notice>
      ) : !open ? (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              show(true);
            }}
          >
            Start a draft
          </Button>
        </div>
      ) : (
        <form
          className="pricing-fields"
          onChange={() => {
            warn(false);
          }}
          onSubmit={write.submit}
          aria-label="Propose craft classes"
        >
          {crafts.map((c) => (
            <Select
              key={c.craft}
              label={c.name ?? c.craft}
              disabled={write.busy}
              name={c.craft}
              defaultValue={live.craftBand[c.craft] ?? ''}
            >
              <option value="">No class</option>
              {live.bands.map((b) => (
                <option key={b.class} value={b.class}>
                  {titleOf(b.class)}
                </option>
              ))}
            </Select>
          ))}
          <Field
            label="Reason for the change"
            name="why"
            disabled={write.busy}
            required
            minLength={10}
            maxLength={500}
          />
          {same && <Notice error>Change at least one craft class.</Notice>}
          {write.feedback !== undefined && <Notice error>{write.feedback}</Notice>}
          <div className="pricing-actions">
            <Button type="submit" disabled={write.busy}>
              Request approval
            </Button>
            <Button
              variant="secondary"
              disabled={write.busy}
              onClick={() => {
                show(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function Activate({
  row,
  ticket,
  stepUp,
  done,
}: {
  readonly row: Row;
  readonly ticket: Ticket;
  readonly stepUp: () => void;
  readonly done: () => void;
}) {
  const form = useForm(async () => {
    await call('activatePricingBands', { draft: row.ruleVersionId, approvalId: ticket.requestId });
    done();
  }, stepUp);
  return (
    <form className="pricing-fields" onSubmit={form.submit}>
      <label>
        <input type="checkbox" required /> Put the approved map for version {row.versionNo} in
        force.
      </label>
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <div>
        <Button type="submit" disabled={form.busy}>
          Activate approved map
        </Button>
      </div>
    </form>
  );
}

function status(row: Row) {
  if (row.status === 'draft') return row.currentBase ? 'Draft' : 'Outdated draft';
  return row.status === 'active' ? 'In force' : 'Superseded';
}
function VersionList({
  page,
  live,
  own,
  crafts,
  stepUp,
  now,
  session,
  done,
  more,
}: Desk & {
  readonly page: Page;
  readonly live: Live | null;
  readonly own: Ticket[];
  readonly crafts: Craft[];
  readonly done: () => void;
  readonly more: (n: number | null) => void;
}) {
  const [chosen, select] = useState<number>();
  const row =
    page.items.find((v) => v.versionNo === chosen) ??
    page.items.find((v) => v.ruleVersionId === live?.ruleVersionId) ??
    page.items[0];
  const mine = row?.writtenBy === session.userRef;
  const ticket = mine
    ? own.find(
        (t) =>
          t.permission === approve &&
          t.requestedBy === session.userRef &&
          t.subjectRef === row.subjectRef,
      )
    : undefined;
  const current = ticket && Date.parse(ticket.expiresAt) > now;
  return (
    <section className="pricing-versions">
      <div>
        <h2>Versions</h2>
        <ul aria-label="Pricing versions">
          {page.items.map((v) => (
            <li key={v.ruleVersionId}>
              <button
                type="button"
                aria-pressed={v.ruleVersionId === row?.ruleVersionId}
                onClick={() => {
                  select(v.versionNo);
                }}
              >
                <strong>Version {v.versionNo}</strong>
                <span>{status(v)}</span>
                <small>{formatDateTime(v.since ?? v.writtenAt)}</small>
              </button>
            </li>
          ))}
        </ul>
        {page.next !== null && (
          <Button
            variant="secondary"
            onClick={() => {
              more(page.next);
            }}
          >
            Older versions
          </Button>
        )}
      </div>
      {row && (
        <article className="pricing-card" key={row.ruleVersionId}>
          <span className="kicker">{status(row)}</span>
          <h2>Bands in version {row.versionNo}</h2>
          {row.since ? (
            <p>
              From {formatDateTime(row.since)}
              {row.until && ' until ' + formatDateTime(row.until)}
            </p>
          ) : (
            <p>
              Written by {mine ? 'you' : row.writtenBy} on {formatDateTime(row.writtenAt)}
            </p>
          )}
          <Bands row={row} />
          <MapList row={row} crafts={crafts} compare={row.status === 'draft' ? live : null} />
          {row.status === 'draft' &&
            (!row.currentBase ? (
              <Notice>This draft predates the current map. Start a new proposal.</Notice>
            ) : !mine ? (
              <p>Review the exact request in Approvals. Only its writer can put it in force.</p>
            ) : !ticket ? (
              <p>No matching request is available. Check your requests in Approvals.</p>
            ) : (
              <>
                <p>
                  {current ? titleOf(ticket.state) : 'Expired'} · {formatDateTime(ticket.expiresAt)}
                </p>
                {current &&
                  ticket.state === 'approved' &&
                  !page.sampleReadOnly &&
                  session.permissions.includes(approve) && (
                    <Activate row={row} ticket={ticket} stepUp={stepUp} done={done} />
                  )}
              </>
            ))}
        </article>
      )}
    </section>
  );
}

export function PricingScreen(props: Desk) {
  const [revision, bump] = useState(0);
  const [before, move] = useState<number | null>(null);
  const [message, say] = useState('');
  function refresh(text: string) {
    move(null);
    say(text);
    bump((n) => n + 1);
  }
  return (
    <section className="pricing" aria-labelledby="pricing-title">
      <header>
        <div>
          <span className="kicker">Shop &nbsp; / &nbsp; Pricing</span>
          <h1 id="pricing-title">Pricing bands</h1>
          <p>Review the range for each craft and the minimum for a single piece.</p>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            refresh('');
          }}
        >
          Refresh pricing
        </Button>
      </header>
      {message && <Notice>{message}</Notice>}
      {before !== null && (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              move(null);
            }}
          >
            Newest versions
          </Button>
        </div>
      )}
      <PricingPage
        {...props}
        key={String(revision) + '/' + String(before)}
        before={before}
        more={move}
        refresh={refresh}
      />
    </section>
  );
}

function PricingPage({
  before,
  session,
  stepUp,
  now,
  more,
  refresh,
}: Desk & {
  readonly before: number | null;
  readonly more: (value: number | null) => void;
  readonly refresh: (s: string) => void;
}) {
  const catalogue = session.permissions.includes('catalogue.view');
  const canAsk = session.permissions.includes(approve);
  const load = useCallback(async () => {
    const [page, bands, crafts, own] = await Promise.all([
      call('pricingVersions', before === null ? {} : { before }),
      call('pricingBands', null),
      catalogue ? call('crafts', null) : [],
      canAsk ? call('ownApprovals', null) : [],
    ]);
    return { page, live: bands.inForce, crafts, own };
  }, [before, catalogue, canAsk]);
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={({ page, live, crafts, own }) => (
        <>
          {!live && <Notice error>No pricing version is in force.</Notice>}
          {page.sampleReadOnly && <Notice>This sample account can read prices only.</Notice>}
          {page.items.length === 0 ? (
            <Notice>No pricing versions on this page.</Notice>
          ) : (
            <VersionList
              page={page}
              live={live}
              crafts={crafts}
              own={own}
              stepUp={stepUp}
              now={now}
              session={session}
              more={more}
              done={() => {
                refresh('Approved map put in force.');
              }}
            />
          )}
          {live && catalogue && before === null && (
            <div className="pricing-tools">
              <Range live={live} crafts={crafts} />
              {canAsk && !page.sampleReadOnly && (
                <Write
                  live={live}
                  crafts={crafts}
                  stepUp={stepUp}
                  asked={() => {
                    refresh('Map sent for approval. Select its draft to follow the request.');
                  }}
                />
              )}
            </div>
          )}
        </>
      )}
    />
  );
}

export function PricingReview({
  subjectRef,
  writer,
  children,
  catalogue,
}: {
  readonly catalogue: boolean;
  readonly subjectRef: string;
  readonly writer: string;
  readonly children: ReactNode;
}) {
  const [open, read] = useState(false);
  if (!open)
    return (
      <Button
        variant="secondary"
        onClick={() => {
          read(true);
        }}
      >
        Review pricing map
      </Button>
    );
  return (
    <PricingProposal catalogue={catalogue} subjectRef={subjectRef} writer={writer}>
      {children}
    </PricingProposal>
  );
}

function PricingProposal({
  subjectRef,
  writer,
  children,
  catalogue,
}: {
  readonly catalogue: boolean;
  readonly subjectRef: string;
  readonly writer: string;
  readonly children: ReactNode;
}) {
  const load = useCallback(async () => {
    const version = Number(/^pricing\.bands@([1-9]\d*):[a-f0-9]{64}$/.exec(subjectRef)?.[1]);
    if (!Number.isSafeInteger(version) || version > 2147483647) return null;
    const [page, bands, crafts] = await Promise.all([
      call('pricingVersions', { version }),
      call('pricingBands', null),
      catalogue ? call('crafts', null) : [],
    ]);
    const row = page.items.find(
      (v) =>
        v.versionNo === version &&
        v.status === 'draft' &&
        v.currentBase &&
        v.subjectRef === subjectRef &&
        v.writtenBy === writer,
    );
    return row && bands.inForce && !page.sampleReadOnly
      ? { row, live: bands.inForce, crafts }
      : null;
  }, [subjectRef, writer, catalogue]);
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(data) =>
        !data ? (
          <Notice error>
            Check the pricing register. This request no longer matches an available draft.
          </Notice>
        ) : (
          <div className="pricing-review">
            <h3>Proposed version {data.row.versionNo}</h3>
            <Bands row={data.row} />
            <MapList row={data.row} crafts={data.crafts} compare={data.live} />
            <p>
              Check every craft ID and class. Approval lets the writer put this version in force.
            </p>
            {children}
          </div>
        )
      }
    />
  );
}
