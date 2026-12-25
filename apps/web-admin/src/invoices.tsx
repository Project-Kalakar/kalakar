import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { paiseOf, rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

import './invoices.css';

// The invoice register (decisions 0082, 0085, 0157). The service owns each series and its counter.
type Invoice = AdminOutput<'invoices'>[number];
type Series = AdminInput<'invoices'>['series'];
const SERIES: readonly (readonly [Series, string])[] = [
  ['B2C', 'Invoices to consumers'],
  ['B2B', 'Invoices to companies'],
  ['CN_B2C', 'Credit notes to consumers'],
  ['CN_B2B', 'Credit notes to companies'],
];

/** The financial year an India day falls in, as DM-04 writes it: April to March, `26-27`. */
export function financialYearOf(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(instant);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const start = month >= 4 ? year : year - 1;
  const short = (n: number) => (n % 100).toString().padStart(2, '0');
  return `${short(start)}-${short(start + 1)}`;
}

/** Rupees, with a credit note's minus sign before them. */
const signed = (minor: string) =>
  minor.startsWith('-') ? '−' + rupees(minor.slice(1)) : rupees(minor);

function InvoiceRow({
  invoice,
  mayCredit,
  stepUp,
  onChanged,
}: {
  readonly invoice: Invoice;
  readonly mayCredit: boolean;
  readonly stepUp: () => void;
  readonly onChanged: (record: Invoice) => void;
}) {
  const [creditNote] = useState(uuidV7);
  const credit = useForm(async () => {
    const record = await call('creditInvoice', { creditNote, invoice: invoice.invoice });
    onChanged(record);
  }, stepUp);
  const { buyer } = invoice;
  const original =
    invoice.reverses === null && (invoice.series === 'B2C' || invoice.series === 'B2B');
  const creditable = mayCredit && original && invoice.creditedBy === null;
  return (
    <li>
      <details>
        <summary>
          <span className="inv-summary">
            <strong>{invoice.number}</strong>
            <time dateTime={invoice.issuedAt}>{formatDateTime(invoice.issuedAt)}</time>
            <span>{original ? (invoice.creditedBy ? 'Credited' : 'Invoice') : 'Credit note'}</span>
            <b>{signed(invoice.grossMinor)}</b>
          </span>
        </summary>
        <div className="inv-body">
          <p>
            Order <code>{buyer.order}</code> · Place of supply {invoice.placeOfSupply}
          </p>
          {buyer.kind === 'corporate' && (
            <details>
              <summary>Company references</summary>
              <p>
                GSTIN <code>{buyer.gstin}</code> · Purchase order <code>{buyer.poReference}</code>
              </p>
            </details>
          )}
          {invoice.reverses !== null && (
            <p>
              Reverses invoice <code>{invoice.reverses}</code>
            </p>
          )}
          {invoice.creditedBy !== null && (
            <p>
              Credited by <code>{invoice.creditedBy}</code>
            </p>
          )}
          <p>
            Before tax <b>{signed(invoice.netMinor)}</b> · Tax <b>{signed(invoice.taxMinor)}</b> at{' '}
            {(invoice.rateBp / 100).toFixed(2)}%
          </p>
          <ol aria-label={'Lines of ' + invoice.number}>
            {invoice.lines.map((line, i) => (
              <li key={i}>
                <span>
                  {line.description} · HSN <code>{line.hsn}</code> · Quantity {line.quantity}
                </span>
                {line.piece !== null && <code>{line.piece}</code>}
                <span>
                  Before tax {signed(line.netMinor)} · Tax {signed(line.taxMinor)} · Total{' '}
                  <b>{signed(line.grossMinor)}</b>
                </span>
              </li>
            ))}
          </ol>
          {creditable && (
            <details>
              <summary>Review a credit note</summary>
              <form onSubmit={credit.submit} aria-label={'Credit ' + invoice.number}>
                <p>
                  This reverses the whole invoice of {signed(invoice.grossMinor)}. Check the
                  document number and order before continuing.
                </p>
                {credit.feedback !== undefined && <Notice error>{credit.feedback}</Notice>}
                <Button type="submit" variant="secondary" disabled={credit.busy}>
                  Issue its credit note (the whole invoice)
                </Button>
              </form>
            </details>
          )}
        </div>
      </details>
    </li>
  );
}

function IssueForm({
  stepUp,
  onIssued,
}: {
  readonly stepUp: () => void;
  readonly onIssued: (record: Invoice) => void;
}) {
  const [invoice, setInvoice] = useState(uuidV7);
  const [kind, setKind] = useState<'consumer' | 'corporate'>('consumer');
  const [lines, setLines] = useState(1);
  const [invalid, problem] = useState<string>();
  const issue = useForm(async (data) => {
    const order = value(data, 'order');
    const buyer: AdminInput<'issueInvoice'>['buyer'] =
      kind === 'consumer'
        ? { kind, order }
        : { kind, order, gstin: value(data, 'gstin'), poReference: value(data, 'po') };
    const asked: AdminInput<'issueInvoice'>['lines'] = [];
    for (let i = 0; i < lines; i++) {
      const grossMinor = paiseOf(value(data, `gross-${i.toString()}`));
      if (grossMinor === null || grossMinor.length > 16) {
        problem(
          'Line ' +
            String(i + 1) +
            ' needs a positive amount with at most two decimal places and up to 16 digits in paise.',
        );
        return;
      }
      const piece = value(data, `piece-${i.toString()}`);
      asked.push({
        piece: piece === '' ? null : piece,
        description: value(data, `description-${i.toString()}`),
        hsn: value(data, `hsn-${i.toString()}`),
        quantity: Number(value(data, `quantity-${i.toString()}`)),
        grossMinor,
      });
    }
    problem(undefined);
    const record = await call('issueInvoice', {
      invoice,
      buyer,
      placeOfSupply: value(data, 'state'),
      lines: asked,
    });
    setInvoice(uuidV7());
    setLines(1);
    setKind('consumer');
    onIssued(record);
  }, stepUp);
  return (
    <form
      key={invoice}
      onChange={() => {
        problem(undefined);
      }}
      onSubmit={issue.submit}
      className="inv-panel inv-issue"
      aria-label="Issue an invoice"
    >
      <fieldset disabled={issue.busy}>
        <h2>Issue an invoice</h2>
        <p>
          Enter the full charge for each line, including tax. Every line must use the same rate.
        </p>
        {invalid !== undefined && <Notice error>{invalid}</Notice>}
        {issue.feedback !== undefined && <Notice error>{issue.feedback}</Notice>}
        <div className="flex flex-wrap items-end gap-3">
          <Select
            name="kind"
            label="For"
            value={kind}
            onChange={(event) => {
              setKind(event.currentTarget.value === 'corporate' ? 'corporate' : 'consumer');
            }}
          >
            <option value="consumer">a consumer</option>
            <option value="corporate">a company</option>
          </Select>
          <Field
            name="order"
            label={kind === 'consumer' ? 'Order (order_…)' : 'Corporate order (corpord_…)'}
            required
          />
          <Field name="state" label="Place of supply (state code)" required pattern="[0-9]{2}" />
          {kind === 'corporate' && (
            <>
              <Field name="gstin" label="Their GSTIN" required />
              <Field name="po" label="Their purchase order" required maxLength={64} />
            </>
          )}
        </div>
        {Array.from({ length: lines }, (_, i) => (
          <fieldset key={i} className="flex flex-wrap items-end gap-3">
            <legend className="text-sm">Line {(i + 1).toString()}</legend>
            <Field
              name={`description-${i.toString()}`}
              label="What it is"
              required
              maxLength={300}
            />
            <Field
              name={`hsn-${i.toString()}`}
              label="HSN code"
              required
              pattern="[0-9]{4}|[0-9]{6}|[0-9]{8}"
            />
            <Field
              name={`quantity-${i.toString()}`}
              label="Quantity"
              required
              defaultValue="1"
              type="number"
              min={1}
              max={2147483647}
              inputMode="numeric"
            />
            <Field
              name={`gross-${i.toString()}`}
              label="Charged, tax included (₹)"
              required
              inputMode="decimal"
            />
            <Field name={`piece-${i.toString()}`} label="Piece (piece_…), if one" />
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setLines((n) => n + 1);
            }}
            disabled={lines >= 200}
          >
            Add a line
          </Button>
          {lines > 1 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setLines((n) => n - 1);
              }}
            >
              Remove last line
            </Button>
          )}
          <Button type="submit" disabled={issue.busy}>
            Issue it
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

interface Access {
  readonly session: Session;
  readonly stepUp: () => void;
}
interface Filter {
  readonly series: Series;
  readonly year: string;
}

function Documents({
  initial,
  filter,
  credit,
  stepUp,
  changed,
}: {
  readonly initial: Invoice[];
  readonly filter: Filter;
  readonly credit: boolean;
  readonly stepUp: () => void;
  readonly changed: (record: Invoice) => void;
}) {
  const [records, set] = useState(initial);
  const [more, showMore] = useState(initial.length === 100);
  const page = useForm(async () => {
    const last = records.at(-1);
    if (!last || !more) return;
    const earlier = await call('invoices', {
      series: filter.series,
      financialYear: filter.year,
      below: last.serial,
    });
    set([...records, ...earlier]);
    showMore(earlier.length === 100);
  });
  return (
    <div className="inv-results">
      {records.length === 0 ? (
        <>
          <h3>None in this series and year.</h3>
          <p>Issued documents will appear here with their number, issue date and total.</p>
        </>
      ) : (
        <ul aria-label="Registered documents">
          {records.map((invoice) => (
            <InvoiceRow
              key={invoice.invoice}
              invoice={invoice}
              mayCredit={credit}
              stepUp={stepUp}
              onChanged={changed}
            />
          ))}
        </ul>
      )}
      {page.feedback !== undefined && <Notice error>{page.feedback}</Notice>}
      {more && (
        <form onSubmit={page.submit}>
          <Button type="submit" variant="secondary" disabled={page.busy}>
            Earlier invoices
          </Button>
        </form>
      )}
    </div>
  );
}

function Register({
  session,
  stepUp,
  filter,
  changed,
}: Access & { readonly filter: Filter; readonly changed: (record: Invoice) => void }) {
  const { year, series } = filter;
  const load = useCallback(async () => {
    const [rates, first] = await Promise.all([
      call('gstRates', null),
      call('invoices', { series, financialYear: year, below: null }),
    ]);
    return { rates, first };
  }, [year, series]);
  const results = usePanel(load);
  return (
    <PanelResult
      data={results.result}
      retry={results.reload}
      render={({ rates, first }) => (
        <div className="inv-grid">
          <section className="inv-panel" aria-labelledby="registered-title">
            <h2 id="registered-title">
              {SERIES.find(([code]) => code === series)?.[1]} · {year}
            </h2>
            <Documents
              initial={first}
              filter={filter}
              credit={session.permissions.includes('order.invoice.credit')}
              stepUp={stepUp}
              changed={changed}
            />
          </section>
          <aside
            className="inv-panel inv-rates"
            data-pending={!rates.some((r) => r.confirmedByCa)}
            aria-label="GST rates in force"
          >
            <span className="kicker">GST rates in force</span>
            {rates.length === 0 ? (
              <>
                <h2>Rates pending</h2>
                <p>
                  No GST rate is in force. The accountant must confirm the applicable rates before
                  real invoices can be issued.
                </p>
              </>
            ) : (
              <>
                <h2>Rates by HSN</h2>
                <ul>
                  {rates.map((rate) => (
                    <li key={rate.hsn}>
                      <div>
                        <code>{rate.hsn}</code> · {(rate.rateBp / 100).toFixed(2)}%
                      </div>
                      <p>{rate.description}</p>
                      <span data-confirmed={rate.confirmedByCa}>
                        {rate.confirmedByCa
                          ? 'Confirmed by the accountant'
                          : 'Not confirmed by the accountant'}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </aside>
        </div>
      )}
    />
  );
}

// Edit both parts before applying. Keep the previous register explicitly
// labelled until the selection is submitted. A new key discards old pages.
export function InvoicesScreen({ session, stepUp }: Access) {
  const [selected, select] = useState<Filter>(() => ({
    series: 'B2C',
    year: financialYearOf(new Date()),
  }));
  const [filter, apply] = useState(selected);
  const [problem, fail] = useState<string>();
  const [revision, reload] = useState(0);
  const [receipt, report] = useState<string>();
  const [writing, compose] = useState(false);
  const show = (next: Filter) => {
    fail(undefined);
    apply(next);
    reload((n) => n + 1);
  };
  const changed = (record: Invoice) => {
    const next = { year: record.financialYear, series: record.series };
    report(
      (record.reverses === null ? 'Invoice issued · ' : 'Credit note issued · ') + record.number,
    );
    select(next);
    show(next);
    compose(false);
  };
  return (
    <section aria-labelledby="invoices-heading" className="inv-page">
      <header>
        <div>
          <span className="kicker">Money · Register</span>
          <h1 id="invoices-heading">Invoices</h1>
        </div>
        {session.permissions.includes('order.invoice.issue') && (
          <Button
            type="button"
            aria-controls="issue-invoice"
            aria-expanded={writing}
            onClick={() => {
              if (!writing) report(undefined);
              compose(!writing);
            }}
          >
            {writing ? 'Hide invoice form' : 'Issue an invoice'}
          </Button>
        )}
      </header>
      {receipt !== undefined && <Notice>{receipt}</Notice>}
      {session.permissions.includes('order.invoice.issue') && (
        <div id="issue-invoice" hidden={!writing}>
          <IssueForm stepUp={stepUp} onIssued={changed} />
        </div>
      )}
      <form
        className="inv-panel inv-filters"
        aria-label="Choose the register"
        onSubmit={(event) => {
          event.preventDefault();
          const year = selected.year;
          if (
            !/^[0-9]{2}-[0-9]{2}$/.test(year) ||
            (Number(year.slice(0, 2)) + 1) % 100 !== Number(year.slice(3))
          ) {
            fail('Enter consecutive years as YY-YY.');
            return;
          }
          report(undefined);
          show(selected);
        }}
      >
        <Select
          name="series"
          label="Series"
          value={selected.series}
          onChange={(event) => {
            const match = SERIES.find(([code]) => code === event.currentTarget.value);
            if (match) select({ ...selected, series: match[0] });
          }}
        >
          {SERIES.map(([code, label]) => (
            <option value={code} key={code}>
              {label}
            </option>
          ))}
        </Select>
        <Field
          name="year"
          label="Financial year"
          value={selected.year}
          placeholder="YY-YY"
          maxLength={5}
          onChange={(event) => {
            fail(undefined);
            select({ ...selected, year: event.currentTarget.value });
          }}
        />
        <Button type="submit" variant="secondary">
          Show register
        </Button>
        {problem !== undefined && <Notice error>{problem}</Notice>}
      </form>
      <Register
        key={revision}
        session={session}
        stepUp={stepUp}
        filter={filter}
        changed={changed}
      />
    </section>
  );
}
