import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { paiseOf, rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

// The invoice register (decision 0082): SVC-10's invoices and credit notes, numbered without a gap.
// Until orders exist (stage 3) a person issues one here. No GST rate is in the database until the
// accountant confirms one (task 2.22), so until then every invoice is refused, by name.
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
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  })
    .format(instant)
    .split('-')
    .map(Number);
  const start = (month ?? 1) >= 4 ? (year ?? 2000) : (year ?? 2000) - 1;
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
  readonly onChanged: () => void;
}) {
  const [creditNote] = useState(uuidV7);
  const credit = useForm(async () => {
    await call('creditInvoice', { creditNote, invoice: invoice.invoice });
    onChanged();
  }, stepUp);
  const buyer =
    invoice.buyer.kind === 'consumer'
      ? invoice.buyer.order
      : `${invoice.buyer.order} · GSTIN ${invoice.buyer.gstin} · PO ${invoice.buyer.poReference}`;
  return (
    <li className="border-b pb-3 text-sm">
      <details>
        <summary className="cursor-pointer">
          <strong>{invoice.number}</strong> · {signed(invoice.grossMinor)} ·{' '}
          {formatDateTime(invoice.issuedAt)}
          {invoice.creditedBy !== null && ' · credited'}
        </summary>
        <div className="mt-2 grid gap-2">
          <p className="break-all">
            For {buyer} · place of supply {invoice.placeOfSupply}
          </p>
          <p>
            Tax {signed(invoice.taxMinor)} at {(invoice.rateBp / 100).toFixed(2)} per cent · before
            tax {signed(invoice.netMinor)}
          </p>
          <ul className="grid gap-1 text-xs">
            {invoice.lines.map((line, i) => (
              <li key={i} className="break-all">
                {line.description} · HSN {line.hsn} · {line.quantity.toString()} ·{' '}
                {signed(line.grossMinor)} (tax {signed(line.taxMinor)})
                {line.piece !== null && ` · ${line.piece}`}
              </li>
            ))}
          </ul>
          {credit.feedback !== undefined && <Notice error>{credit.feedback}</Notice>}
          {mayCredit && invoice.reverses === null && invoice.creditedBy === null && (
            <form onSubmit={credit.submit} aria-label={`Credit ${invoice.number}`}>
              <Button type="submit" variant="secondary" disabled={credit.busy}>
                Issue its credit note (the whole invoice)
              </Button>
            </form>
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
  readonly onIssued: () => void;
}) {
  const [invoice, setInvoice] = useState(uuidV7);
  const [kind, setKind] = useState<'consumer' | 'corporate'>('consumer');
  const [lines, setLines] = useState(1);
  const issue = useForm(async (data) => {
    const order = value(data, 'order');
    const buyer: AdminInput<'issueInvoice'>['buyer'] =
      kind === 'consumer'
        ? { kind, order }
        : { kind, order, gstin: value(data, 'gstin'), poReference: value(data, 'po') };
    const asked = Array.from({ length: lines }, (_, i) => {
      const grossMinor = paiseOf(value(data, `gross-${i.toString()}`));
      if (grossMinor === null) throw new Error('Enter each amount in rupees, above nothing.');
      const piece = value(data, `piece-${i.toString()}`);
      return {
        piece: piece === '' ? null : piece,
        description: value(data, `description-${i.toString()}`),
        hsn: value(data, `hsn-${i.toString()}`),
        quantity: Number(value(data, `quantity-${i.toString()}`)),
        grossMinor,
      };
    });
    await call('issueInvoice', {
      invoice,
      buyer,
      placeOfSupply: value(data, 'state'),
      lines: asked,
    });
    setInvoice(uuidV7());
    onIssued();
  }, stepUp);
  return (
    <form onSubmit={issue.submit} className="grid gap-3" aria-label="Issue an invoice">
      <h3 className="font-semibold">Issue an invoice</h3>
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
          <Field name={`description-${i.toString()}`} label="What it is" required maxLength={300} />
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
        >
          Add a line
        </Button>
        <Button type="submit" disabled={issue.busy}>
          Issue it
        </Button>
      </div>
    </form>
  );
}

/** The Invoices section of the console. */
export function InvoicesScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const [series, setSeries] = useState<Series>('B2C');
  const [year, setYear] = useState(() => financialYearOf(new Date()));
  const [pages, setPages] = useState(1);
  const [revision, setRevision] = useState(0);
  const changed = () => {
    setRevision((n) => n + 1);
  };
  const load = useCallback(async () => {
    const [rates, first] = await Promise.all([
      call('gstRates', null),
      call('invoices', { series, financialYear: year, below: null }),
    ]);
    const invoices = [...first];
    let page = first;
    for (let n = 1; n < pages && page.length > 0; n++) {
      const last = page.at(-1);
      if (last === undefined) break;
      page = await call('invoices', { series, financialYear: year, below: last.serial });
      invoices.push(...page);
    }
    return { rates, invoices, more: page.length >= 100 };
  }, [series, year, pages, revision]);
  const all = usePanel(load);
  const mayIssue = session.permissions.includes('order.invoice.issue');
  const mayCredit = session.permissions.includes('order.invoice.credit');
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="invoices-heading">
      <h2 id="invoices-heading" className="font-semibold">
        Invoices
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <Select
          name="series"
          label="Series"
          value={series}
          onChange={(event) => {
            const chosen = SERIES.find(([code]) => code === event.currentTarget.value);
            if (chosen !== undefined) setSeries(chosen[0]);
            setPages(1);
          }}
        >
          {SERIES.map(([code, words]) => (
            <option key={code} value={code}>
              {words}
            </option>
          ))}
        </Select>
        <Field
          name="year"
          label="Financial year"
          value={year}
          pattern="[0-9]{2}-[0-9]{2}"
          onChange={(event) => {
            const typed = event.currentTarget.value;
            if (/^[0-9]{2}-[0-9]{2}$/.test(typed)) {
              setYear(typed);
              setPages(1);
            }
          }}
        />
      </div>
      <PanelResult
        data={all.result}
        retry={all.reload}
        render={({ rates, invoices, more }) => (
          <>
            <div className="grid gap-1 text-sm" aria-label="GST rates in force">
              {rates.length === 0 ? (
                <p>No GST rate is in force: none has been confirmed by the accountant yet.</p>
              ) : (
                rates.map((rate) => (
                  <p key={rate.hsn}>
                    HSN {rate.hsn} · {rate.description} · {(rate.rateBp / 100).toFixed(2)} per cent
                    {rate.confirmedByCa ? '' : ' · not confirmed by the accountant'}
                  </p>
                ))
              )}
            </div>
            {invoices.length === 0 ? (
              <p className="text-sm">None in this series and year.</p>
            ) : (
              <ul className="grid gap-3">
                {invoices.map((invoice) => (
                  <InvoiceRow
                    key={invoice.invoice}
                    invoice={invoice}
                    mayCredit={mayCredit}
                    stepUp={stepUp}
                    onChanged={changed}
                  />
                ))}
              </ul>
            )}
            {more && (
              <Button
                variant="secondary"
                onClick={() => {
                  setPages((n) => n + 1);
                }}
              >
                Earlier invoices
              </Button>
            )}
          </>
        )}
      />
      {mayIssue && <IssueForm stepUp={stepUp} onIssued={changed} />}
    </section>
  );
}
