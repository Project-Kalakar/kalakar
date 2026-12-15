import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { paiseOf, rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// The pricing engine (decision 0087; DM-18 §08): the blueprint's bands and floor, and the crafts'
// classes, which one founder writes and the other approves in Approvals before its writer puts it in
// force. The figures are the blueprint's; only the map is ours.
type Bands = AdminOutput<'pricingBands'>;
type Craft = AdminOutput<'crafts'>[number];
type Quote = AdminOutput<'pricingQuote'>;
const PENDING = 'kalakar-pricing-requests';

function pending(): Record<string, string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(PENDING) ?? '{}');
    return typeof kept === 'object' && kept !== null ? (kept as Record<string, string>) : {};
  } catch {
    return {};
  }
}
function remember(draft: string, requestId: string | null): void {
  const kept = Object.entries(pending()).filter(([one]) => one !== draft);
  const all = Object.fromEntries(requestId === null ? kept : [...kept, [draft, requestId]]);
  localStorage.setItem(PENDING, JSON.stringify(all));
}

const nameOf = (crafts: readonly Craft[], craft: string) =>
  crafts.find((one) => one.craft === craft)?.name ?? craft;
const times = (bp: number) => `×${(bp / 10_000).toString()}`;

function ClassList({
  map,
  crafts,
  label,
}: {
  readonly map: Readonly<Record<string, string>>;
  readonly crafts: readonly Craft[];
  readonly label: string;
}) {
  const entries = Object.entries(map);
  if (entries.length === 0) return <Notice>No craft has a class.</Notice>;
  return (
    <ul className="grid gap-1 text-sm" aria-label={label}>
      {entries.map(([craft, cls]) => (
        <li key={craft}>
          {nameOf(crafts, craft)}: {labelOf(cls)}
        </li>
      ))}
    </ul>
  );
}

function Drafts({
  bands,
  crafts,
  session,
  stepUp,
  onChanged,
}: {
  readonly bands: Bands;
  readonly crafts: readonly Craft[];
  readonly session: Session;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [asked, setAsked] = useState(pending);
  const activate = useForm(async (data) => {
    const draft = value(data, 'draft');
    const approvalId = asked[draft];
    if (approvalId === undefined) return;
    await call('activatePricingBands', { draft, approvalId });
    remember(draft, null);
    setAsked(pending());
    onChanged();
  }, stepUp);
  if (bands.drafts.length === 0) return null;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="pricing-drafts-heading">
      <h2 id="pricing-drafts-heading" className="font-semibold">
        Waiting for approval
      </h2>
      {activate.feedback !== undefined && <Notice error>{activate.feedback}</Notice>}
      <ul className="grid gap-3">
        {bands.drafts.map((d) => {
          const mine = d.writtenBy === session.userRef;
          return (
            <li key={d.draft} className="grid gap-1 text-sm">
              <span>
                Version {d.versionNo}, written {formatDateTime(d.writtenAt)}
                {mine ? ' by you' : ''}:
              </span>
              <ClassList
                map={d.craftBand}
                crafts={crafts}
                label={`Classes of version ${d.versionNo.toString()}`}
              />
              {mine && asked[d.draft] !== undefined && (
                <form
                  onSubmit={activate.submit}
                  aria-label={`Put pricing version ${d.versionNo.toString()} in force`}
                >
                  <input type="hidden" name="draft" value={d.draft} />
                  <Button type="submit" variant="secondary" disabled={activate.busy}>
                    Put it in force
                  </Button>
                </form>
              )}
              {!mine && (
                <span className="text-xs">
                  Read the classes above, then approve them in Approvals: its writer puts it in
                  force.
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Write({
  bands,
  crafts,
  stepUp,
  onAsked,
}: {
  readonly bands: NonNullable<Bands['inForce']>;
  readonly crafts: readonly Craft[];
  readonly stepUp: () => void;
  readonly onAsked: () => void;
}) {
  const [draft, setDraft] = useState(uuidV7);
  const [sent, setSent] = useState<string | null>(null);
  const write = useForm(async (data) => {
    const craftBand: Record<string, string> = {};
    for (const { craft } of crafts) {
      const cls = value(data, craft);
      if (cls !== '') craftBand[craft] = cls;
    }
    const { requestId } = await call('writePricingBands', {
      draft,
      craftBand,
      justification: value(data, 'justification'),
    });
    remember(draft, requestId);
    setSent(requestId);
    setDraft(uuidV7());
    onAsked();
  }, stepUp);
  if (crafts.length === 0) {
    return <Notice>There is no craft in the catalogue to give a class to yet.</Notice>;
  }
  return (
    <form
      className="auth-panel grid gap-3 p-5"
      onSubmit={write.submit}
      aria-label="Write the crafts' classes"
    >
      <h2 className="font-semibold">Give each craft its class</h2>
      <p className="text-sm">
        A new version keeps the bands and the floor above, and changes only which class each craft
        is in. The other founder approves exactly this in Approvals.
      </p>
      {crafts.map(({ craft, name }) => (
        <Select
          key={craft}
          label={name ?? craft}
          name={craft}
          defaultValue={bands.craftBand[craft] ?? ''}
        >
          <option value="">No class</option>
          {bands.bands.map((band) => (
            <option key={band.class} value={band.class}>
              {labelOf(band.class)}
            </option>
          ))}
        </Select>
      ))}
      <Field label="Why" name="justification" required maxLength={500} />
      {write.feedback !== undefined && <Notice error>{write.feedback}</Notice>}
      {sent !== null && (
        <Notice>Sent for approval. Its writer puts it in force once approved.</Notice>
      )}
      <Button type="submit" disabled={write.busy}>
        Ask the other founder to approve
      </Button>
    </form>
  );
}

function Range({
  bands,
  crafts,
}: {
  readonly bands: NonNullable<Bands['inForce']>;
  readonly crafts: readonly Craft[];
}) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [problem, setProblem] = useState<string>();
  const ask = useForm(async (data) => {
    setQuote(null);
    setProblem(undefined);
    const payoutMinor = paiseOf(value(data, 'payout'));
    if (payoutMinor === null) {
      setProblem('Type the maker’s payout in rupees');
      return;
    }
    setQuote(await call('pricingQuote', { craft: value(data, 'craft'), payoutMinor }));
  });
  const classed = crafts.filter(({ craft }) => bands.craftBand[craft] !== undefined);
  return (
    <form className="auth-panel grid gap-3 p-5" onSubmit={ask.submit} aria-label="A price's range">
      <h2 className="font-semibold">A price’s range</h2>
      {classed.length === 0 ? (
        <Notice>No craft has a class yet, so the engine gives no range.</Notice>
      ) : (
        <>
          <Select label="Craft" name="craft">
            {classed.map(({ craft, name }) => (
              <option key={craft} value={craft}>
                {name ?? craft}
              </option>
            ))}
          </Select>
          <Field label="The maker’s payout (₹)" name="payout" required inputMode="decimal" />
          <Button type="submit" variant="secondary" disabled={ask.busy}>
            Show the range
          </Button>
        </>
      )}
      {(problem ?? ask.feedback) !== undefined && <Notice error>{problem ?? ask.feedback}</Notice>}
      {quote !== null && (
        <Notice>
          {labelOf(quote.class)}: from {rupees(quote.minMinor)} to {rupees(quote.maxMinor)}
          {quote.belowFloor
            ? `, all under the ${rupees(quote.floorMinor)} floor: to be bundled, never listed alone`
            : ''}
          .
        </Notice>
      )}
    </form>
  );
}

/** The Pricing section of the console. */
export function PricingScreen({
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
    const [bands, crafts] = await Promise.all([call('pricingBands', null), call('crafts', null)]);
    return { bands, crafts };
  }, [revision]);
  const both = usePanel(load);
  return (
    <PanelResult
      data={both.result}
      retry={both.reload}
      render={({ bands, crafts }) => (
        <div className="grid gap-4">
          <p className="max-w-3xl text-sm">
            A shop price is the maker’s payout times the band of the craft’s class. The bands and
            the floor are the blueprint’s; which class each craft is in is the founders’ to write.
          </p>
          {bands.inForce === null ? (
            <Notice error>No pricing rule is in force.</Notice>
          ) : (
            <>
              <section className="auth-panel grid gap-3 p-5" aria-labelledby="bands-heading">
                <h2 id="bands-heading" className="font-semibold">
                  Version {bands.inForce.versionNo} in force since{' '}
                  {formatDateTime(bands.inForce.since)}
                </h2>
                <table className="text-sm" aria-label="Bands in force">
                  <thead>
                    <tr>
                      <th className="text-left">Class</th>
                      <th className="text-left">Priced on</th>
                      <th className="text-left">Band</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bands.inForce.bands.map((band) => (
                      <tr key={band.class}>
                        <td>{labelOf(band.class)}</td>
                        <td>{labelOf(band.basis)}</td>
                        <td>
                          {times(band.minBp)} to {times(band.maxBp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-sm">
                  Under {rupees(bands.inForce.floorMinor)} a piece is bundled, never listed alone.
                </p>
                <ClassList map={bands.inForce.craftBand} crafts={crafts} label="Classes in force" />
              </section>
              <Drafts
                bands={bands}
                crafts={crafts}
                session={session}
                stepUp={stepUp}
                onChanged={changed}
              />
              <Range bands={bands.inForce} crafts={crafts} />
              <Write bands={bands.inForce} crafts={crafts} stepUp={stepUp} onAsked={changed} />
            </>
          )}
        </div>
      )}
    />
  );
}
