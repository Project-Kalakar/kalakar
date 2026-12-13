import type { OpsOutput } from '@kalakar/contracts/ops';
import { useState } from 'react';
import { call, problemOf } from '../api.js';
import { bgOf, day, dayTime, fgOf, rupees, said, short, toneOf, uuidV7 } from '../kh.js';
import { Head, Main, SectionTitle, useLoad } from '../page.js';
import { DataTable, Notice, useWidth, type Row } from '../parts.js';
import { A, go } from '../router.js';
import { useDesk } from '../shell.js';

// Hub Batches.dc.html and Hub Batch.dc.html (task 2.18; DM-08 §03 to §07).
type Batch = OpsOutput<'batch'>;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATES = [
  'draft',
  'open',
  'sealed',
  'dispatched',
  'in_transit',
  'arrived',
  'reconciling',
  'disputed',
  'reconciled',
  'closed',
  'cancelled',
];
const HERE = ['arrived', 'reconciling', 'disputed', 'reconciled', 'closed'];

/** Today in India, as `2026-12-11`. */
function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
function addDays(iso: string, n: number): string {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + n);
  return at.toISOString().slice(0, 10);
}
/** The Monday of the week a day is in, and the fourteen days from it. */
function fortnight(
  iso: string,
): readonly { readonly iso: string; readonly w: string; readonly n: number }[] {
  const at = new Date(`${iso}T00:00:00Z`);
  const monday = addDays(iso, -((at.getUTCDay() + 6) % 7));
  return Array.from({ length: 14 }, (_, i) => {
    const d = addDays(monday, i);
    return { iso: d, w: WEEKDAYS[i % 7] ?? '', n: Number(d.slice(8)) };
  });
}
const chipStyle = (state: string) => ({
  background: bgOf(toneOf(said(state))),
  color: fgOf(toneOf(said(state))),
});

export function Batches() {
  const [tab, setTab] = useState<'cal' | 'list'>(
    new URLSearchParams(window.location.search).get('tab') === 'list' ? 'list' : 'cal',
  );
  const wide = useWidth() >= 720;
  const [filter, setFilter] = useState({ cluster: '', state: '', from: '' });
  const [trouble, setTrouble] = useState<{ title: string; code: string } | null>(null);
  const calendar = useLoad(() => call('calendar', null), []);
  const batches = useLoad(() => call('batches', { clusterId: null }), []);
  const today = todayIst();
  const days = fortnight(today);
  const all = batches.data ?? [];
  const byDeparture = new Map(all.map((b) => [b.departure, b]));
  const start = (departure: string) => {
    call('createBatch', {
      batchId: uuidV7(),
      departure,
      transportMode: 'bus_parcel',
      carrierNote: 'Recorded at the hub',
    })
      .then((made) => {
        go(`/batches/${made.batch}`);
      })
      .catch((failure: unknown) => {
        const p = problemOf(failure);
        setTrouble({ title: p.title, code: p.code });
      });
  };
  const cellOf = (cluster: NonNullable<typeof calendar.data>[number], iso: string) => {
    const departure = cluster.departures.find(({ date }) => date === iso);
    const closure = cluster.closures.find(
      ({ closedFrom, closedTo }) => closedFrom <= iso && iso <= closedTo,
    );
    const batch = departure === undefined ? undefined : byDeparture.get(departure.departure);
    return { departure, closure, batch };
  };
  const shown = all.filter(
    (b) =>
      (filter.cluster === '' || b.clusterId === filter.cluster) &&
      (filter.state === '' || b.state === filter.state) &&
      (filter.from === '' || b.departureDate >= filter.from),
  );
  const rows: Row[] = shown.map((b) => ({
    key: b.batch,
    hi: b.state === 'disputed',
    open: () => {
      go(`/batches/${b.batch}`);
    },
    cells: {
      id: { t: 'id', v: b.batch },
      c: b.clusterName,
      dep: { t: 'mono', v: day(b.departureDate) },
      st: { t: 'chip', v: said(b.state) },
      n: { t: 'mono', v: String(b.lineCount) },
      arr: {
        t: 'mono',
        v: b.arrivedAt !== null ? day(b.arrivedAt) : b.state === 'cancelled' ? '—' : 'not yet',
      },
    },
  }));
  const select = {
    flex: '1 1 160px',
    maxWidth: '240px',
    height: 'var(--ctl-h)',
    padding: '0 10px',
    border: '1px solid var(--line-strong)',
    background: 'var(--surface)',
    font: '400 14px/1 var(--font-body)',
    color: 'var(--text)',
  };
  const first = days[0];
  const last = days.at(-1);
  return (
    <Main label="Hub · Batches" gap="16px">
      <Head kicker="Stock · trips from the clusters" title="Batches" />
      <div
        role="tablist"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          maxWidth: '360px',
          border: '1px solid var(--line-strong)',
        }}
      >
        {(
          [
            ['cal', 'Calendar'],
            ['list', 'List'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => {
              setTab(k);
            }}
            style={{
              height: 'var(--ctl-h)',
              border: '0',
              background: tab === k ? 'var(--primary)' : 'transparent',
              color: tab === k ? 'var(--on-primary)' : 'var(--text)',
              font: '500 14.5px/1 var(--font-body)',
            }}
          >
            {l}
          </button>
        ))}
      </div>
      {trouble !== null && <Notice tone="error" title={trouble.title} code={trouble.code} />}
      {tab === 'cal' && (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px 16px',
            }}
          >
            <span style={{ font: '600 16px/1.3 var(--font-body)' }}>
              {first === undefined || last === undefined
                ? ''
                : `${String(first.n)} – ${day(last.iso)}`}
            </span>
            <span
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '12px',
                font: '400 12.5px/1.3 var(--font-body)',
                color: 'var(--text-2)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <span
                  style={{
                    width: '12px',
                    height: '12px',
                    background: 'var(--st-info-bg)',
                    border: '1px solid var(--line-strong)',
                  }}
                />
                Departure
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <span
                  style={{
                    width: '12px',
                    height: '12px',
                    background:
                      'repeating-linear-gradient(135deg,var(--st-bad-bg) 0 3px,transparent 3px 6px)',
                    border: '1px solid var(--st-bad-fg)',
                  }}
                />
                Closed: can’t send
              </span>
            </span>
          </div>
          {calendar.state === 'error' && (
            <Notice
              tone="error"
              title="The calendar didn’t load."
              code={[calendar.code, calendar.refNo].filter(Boolean).join(' · ')}
              action="Try again"
              onAction={calendar.reload}
            />
          )}
          {wide ? (
            <div
              style={{
                overflowX: 'auto',
                border: '1px solid var(--line)',
                background: 'var(--surface)',
              }}
            >
              <div
                style={{
                  minWidth: '900px',
                  display: 'grid',
                  gridTemplateColumns: '150px repeat(14,minmax(0,1fr))',
                }}
              >
                <span
                  style={{
                    padding: '8px 10px',
                    background: 'var(--sunken)',
                    borderBottom: '1px solid var(--line)',
                    font: '500 10.5px/1.3 var(--font-code)',
                    letterSpacing: '.1em',
                    textTransform: 'uppercase',
                    color: 'var(--text-3)',
                  }}
                >
                  Cluster
                </span>
                {days.map((d) => (
                  <span
                    key={d.iso}
                    style={{
                      padding: '6px 4px',
                      textAlign: 'center',
                      background: d.iso === today ? 'var(--primary)' : 'var(--sunken)',
                      borderBottom: '1px solid var(--line)',
                      borderLeft: '1px solid var(--line)',
                      font: '500 11px/1.3 var(--font-code)',
                      color: d.iso === today ? 'var(--on-primary)' : 'var(--text-2)',
                    }}
                  >
                    {d.w}
                    <br />
                    {d.n}
                  </span>
                ))}
                {(calendar.data ?? []).map((c) => (
                  <div key={c.cluster.id} style={{ display: 'contents' }}>
                    <span
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'center',
                        gap: '2px',
                        padding: '8px 10px',
                        borderBottom: '1px solid var(--line)',
                      }}
                    >
                      <span style={{ font: '600 13.5px/1.2 var(--font-body)' }}>
                        {c.cluster.name}
                      </span>
                      <span
                        style={{ font: '400 11.5px/1.2 var(--font-code)', color: 'var(--text-3)' }}
                      >
                        sends on {WEEKDAYS[(c.cluster.batchWeekday + 6) % 7]}
                      </span>
                    </span>
                    {days.map((d) => {
                      const { departure, closure, batch } = cellOf(c, d.iso);
                      return (
                        <span
                          key={d.iso}
                          style={{
                            minHeight: '64px',
                            padding: '4px',
                            boxSizing: 'border-box',
                            borderBottom: '1px solid var(--line)',
                            borderLeft: '1px solid var(--line)',
                            background:
                              closure !== undefined
                                ? 'repeating-linear-gradient(135deg,var(--st-bad-bg) 0 4px,transparent 4px 9px)'
                                : d.iso === today
                                  ? 'var(--hover)'
                                  : 'transparent',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '3px',
                          }}
                        >
                          {batch !== undefined ? (
                            <A
                              href={`/batches/${batch.batch}`}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '2px',
                                padding: '4px',
                                ...chipStyle(batch.state),
                                font: '500 10.5px/1.25 var(--font-code)',
                              }}
                            >
                              {said(batch.state)}
                              <span
                                style={{ fontWeight: '400' }}
                              >{`${String(batch.lineCount)} pcs`}</span>
                            </A>
                          ) : departure?.status === 'planned' && d.iso >= today ? (
                            <button
                              type="button"
                              onClick={() => {
                                start(departure.departure);
                              }}
                              title="Start a batch on this departure"
                              style={{
                                padding: '4px',
                                border: '0',
                                background: 'var(--st-info-bg)',
                                color: 'var(--st-info-fg)',
                                font: '500 10.5px/1.25 var(--font-code)',
                                textAlign: 'left',
                              }}
                            >
                              departure
                            </button>
                          ) : null}
                          {closure !== undefined && (
                            <span
                              style={{
                                font: '500 10px/1.2 var(--font-code)',
                                color: 'var(--st-bad-fg)',
                              }}
                            >
                              {closure.reasonCode}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                border: '1px solid var(--line)',
                background: 'var(--surface)',
              }}
            >
              {days
                .map((d) => ({
                  d,
                  items: (calendar.data ?? []).flatMap((c) => {
                    const { departure, closure, batch } = cellOf(c, d.iso);
                    if (batch !== undefined) {
                      return [
                        {
                          key: batch.batch,
                          l: `${c.cluster.name} · ${String(batch.lineCount)} pcs`,
                          st: said(batch.state),
                          href: `/batches/${batch.batch}`,
                          style: chipStyle(batch.state),
                        },
                      ];
                    }
                    if (closure !== undefined) {
                      return [
                        {
                          key: `${c.cluster.id}-${d.iso}`,
                          l: `${c.cluster.name} · closed`,
                          st: closure.reasonCode,
                          href: '',
                          style: { background: 'var(--st-bad-bg)', color: 'var(--st-bad-fg)' },
                        },
                      ];
                    }
                    if (departure?.status === 'planned') {
                      return [
                        {
                          key: departure.departure,
                          l: `${c.cluster.name} · departure`,
                          st: 'planned',
                          href: '',
                          style: { background: 'var(--st-info-bg)', color: 'var(--st-info-fg)' },
                        },
                      ];
                    }
                    return [];
                  }),
                }))
                .filter(({ items }) => items.length > 0)
                .map(({ d, items }) => (
                  <div
                    key={d.iso}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '64px minmax(0,1fr)',
                      gap: '10px',
                      padding: '10px 12px',
                      borderBottom: '1px solid var(--line)',
                      background: d.iso === today ? 'var(--hover)' : 'transparent',
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                        font: '500 12px/1.2 var(--font-code)',
                        color: 'var(--text-2)',
                      }}
                    >
                      {d.w}
                      <span style={{ fontSize: '18px', color: 'var(--text)' }}>{d.n}</span>
                    </span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {items.map((i) => {
                        const style = {
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '8px',
                          minHeight: '44px',
                          padding: '6px 10px',
                          ...i.style,
                          font: '500 14px/1.25 var(--font-body)',
                        };
                        const inner = (
                          <>
                            {i.l}
                            <span style={{ font: '500 11.5px/1 var(--font-code)' }}>{i.st}</span>
                          </>
                        );
                        return i.href === '' ? (
                          <span key={i.key} style={style}>
                            {inner}
                          </span>
                        ) : (
                          <A key={i.key} href={i.href} style={style}>
                            {inner}
                          </A>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </>
      )}
      {tab === 'list' && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <select
              value={filter.cluster}
              onChange={(event) => {
                const cluster = event.currentTarget.value;
                setFilter((f) => ({ ...f, cluster }));
              }}
              aria-label="Cluster"
              style={select}
            >
              <option value="">All clusters</option>
              {(calendar.data ?? []).map(({ cluster }) => (
                <option key={cluster.id} value={cluster.id}>
                  {cluster.name}
                </option>
              ))}
            </select>
            <select
              value={filter.state}
              onChange={(event) => {
                const state = event.currentTarget.value;
                setFilter((f) => ({ ...f, state }));
              }}
              aria-label="State"
              style={select}
            >
              <option value="">All states</option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {said(s)}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={filter.from}
              onChange={(event) => {
                const from = event.currentTarget.value;
                setFilter((f) => ({ ...f, from }));
              }}
              aria-label="Departs on or after"
              style={{
                ...select,
                maxWidth: '200px',
                boxSizing: 'border-box',
                font: '400 13.5px/1 var(--font-code)',
              }}
            />
          </div>
          <DataTable
            label="Batches"
            cols={[
              { k: 'id', l: 'Batch', w: '190px' },
              { k: 'c', l: 'Cluster' },
              { k: 'dep', l: 'Departs' },
              { k: 'st', l: 'State' },
              { k: 'n', l: 'Pieces', al: 'right' },
              { k: 'arr', l: 'Arrived' },
            ]}
            rows={rows}
            state={batches.state === 'ready' || batches.state === 'empty' ? 'ready' : batches.state}
            errCode={batches.code}
            errRef={batches.refNo}
            onRetry={batches.reload}
            emptyTitle="No batches match these filters."
            minW="760px"
          />
        </>
      )}
    </Main>
  );
}

/** What can be done next with a batch, by its state (DM-08 §04). */
function nextStep(batch: Batch, codes: OpsOutput<'codes'> | null) {
  const open = batch.discrepancies.filter(({ status }) => status === 'open').length;
  const unchecked = batch.lines.some(({ outcome }) => outcome === null);
  const now = () => ({ occurredAt: new Date().toISOString(), clockAt: new Date().toISOString() });
  const by = { batch: batch.batch };
  switch (batch.state) {
    case 'draft':
      return { l: 'Open batch', run: () => call('openBatch', by) };
    case 'open':
      return {
        l: 'Seal manifest',
        run: () => call('sealBatch', by),
        off: batch.lines.length === 0 ? 'Put a piece on the batch first' : '',
      };
    case 'sealed':
      return { l: 'Mark dispatched', run: () => call('dispatchBatch', { ...by, device: now() }) };
    case 'dispatched':
      return { l: 'Mark in transit', run: () => call('confirmTransit', by) };
    case 'in_transit':
      return { l: 'Mark arrived', run: () => call('recordArrival', by) };
    case 'reconciling':
    case 'disputed':
      return {
        l: 'Finish reconciling',
        run: () => call('completeReconciliation', by),
        off:
          open > 0 ? 'Resolve every discrepancy first' : unchecked ? 'Check every line first' : '',
      };
    case 'reconciled': {
      const [reason] = codes?.batch ?? [];
      return {
        l: 'Close batch',
        run: () =>
          call('closeBatch', {
            ...by,
            reasonCode: reason ?? '',
            costNothing: BigInt(batch.freightMinor) === 0n,
          }),
        off: reason === undefined ? 'No batch reason code is written yet' : '',
      };
    }
    case 'arrived':
    case 'closed':
    case 'cancelled':
      return null;
  }
}

export function Batch({ batch: ref }: { readonly batch: string }) {
  const { session, withStepUp, refresh } = useDesk();
  const [said_, setSaid] = useState<{
    tone: 'success' | 'error';
    title: string;
    code: string;
    refNo: string;
  } | null>(null);
  const loaded = useLoad(
    () => call('batch', { batch: ref }),
    [ref],
    () => false,
  );
  const codes = useLoad(
    () => call('codes', null),
    [],
    () => false,
  );
  const batch = loaded.data;
  if (batch === null) {
    return (
      <Main label="Hub · Batch" gap="16px">
        <A
          href="/batches?tab=list"
          style={{
            alignSelf: 'flex-start',
            minHeight: '32px',
            display: 'flex',
            alignItems: 'center',
            font: '500 14px/1 var(--font-body)',
          }}
        >
          ← Batches
        </A>
        {loaded.state === 'error' && (
          <Notice
            tone="error"
            title="This batch didn’t load."
            code={[loaded.code, loaded.refNo].filter(Boolean).join(' · ')}
            action="Try again"
            onAction={loaded.reload}
          />
        )}
      </Main>
    );
  }
  const step = nextStep(batch, codes.data);
  const run = (doing: () => Promise<unknown>, what: string, why = '') => {
    withStepUp(doing, why)
      .then(() => {
        setSaid({ tone: 'success', title: `${what}: done.`, code: '', refNo: '' });
        loaded.reload();
        refresh();
      })
      .catch((failure: unknown) => {
        const p = problemOf(failure);
        setSaid({ tone: 'error', title: p.title, code: p.code, refNo: short(p.ref) });
      });
  };
  const here = HERE.includes(batch.state);
  const notScanned = batch.lines.filter(({ booked }) => !booked);
  const lineNo = (line: string | null) => batch.lines.findIndex((l) => l.line === line) + 1;
  const [resolution] = codes.data?.discrepancy ?? [];
  const now = Date.now();
  const dRows: Row[] = batch.discrepancies.map((d) => {
    const settled = d.status !== 'open';
    const late = !settled && Date.parse(d.dueAt) < now;
    const mine = d.owner === session.userRef;
    return {
      key: d.discrepancy,
      hi: late,
      cells: {
        k: { t: 'chip', v: said(d.kind) },
        w: {
          t: 'mono',
          v: d.line === null ? d.found : `line ${String(lineNo(d.line))} · ${short(d.found)}`,
        },
        r: { t: 'mono', v: d.reasonCode },
        o: { t: 'id', v: d.owner, sub: mine ? 'you' : '' },
        due: { t: 'mono', v: dayTime(d.dueAt), sub: late ? 'overdue' : '' },
        st: { t: 'chip', v: late ? 'overdue' : said(d.status) },
        loss: { t: 'mono', v: d.lossMinor === null ? '—' : rupees(d.lossMinor) },
        x: {
          t: 'acts',
          acts: settled
            ? []
            : [
                {
                  label: 'Resolve',
                  kind: 'primary',
                  off: resolution === undefined,
                  title:
                    resolution === undefined ? 'No discrepancy reason code is written yet' : '',
                  on: () => {
                    if (mine) {
                      setSaid({
                        tone: 'error',
                        title: 'You own this discrepancy, so someone else must resolve it.',
                        code: 'LOGISTICS.OWN_DISCREPANCY',
                        refNo: '',
                      });
                      return;
                    }
                    if (resolution === undefined) return;
                    run(
                      () =>
                        call('settleDiscrepancy', {
                          discrepancy: d.discrepancy,
                          reasonCode: resolution,
                          lossMinor: null,
                        }),
                      'Discrepancy resolved by you as the second person',
                      'Resolving a discrepancy needs step-up',
                    );
                  },
                },
              ],
        },
      },
    };
  });
  const mRows: Row[] = batch.lines.map((l) => ({
    key: l.line,
    cells: {
      p: { t: 'id', v: l.piece },
      a: { t: 'id', v: l.artisan },
      k: said(l.kind === 'return_to_maker' ? 'returning to maker' : l.kind),
      wt: { t: 'mono', v: `${String(l.weightG)} g` },
      rc: { t: 'mono', v: l.receiptRef },
      o: l.outcome === null ? { t: 'mono', v: 'not yet scanned' } : { t: 'chip', v: l.outcome },
    },
  }));
  const pct = batch.lineCount === 0 ? 0 : (batch.booked / batch.lineCount) * 100;
  return (
    <Main label="Hub · Batch" gap="16px">
      <A
        href="/batches?tab=list"
        style={{
          alignSelf: 'flex-start',
          minHeight: '32px',
          display: 'flex',
          alignItems: 'center',
          font: '500 14px/1 var(--font-body)',
        }}
      >
        ← Batches
      </A>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: '12px 20px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '0' }}>
          <span
            style={{
              font: '500 10.5px/1.3 var(--font-code)',
              letterSpacing: '.12em',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            Batch · {batch.clusterName}
          </span>
          <h1
            style={{
              margin: '0',
              font: '500 clamp(17px,2vw,22px)/1.25 var(--font-code)',
              wordBreak: 'break-all',
            }}
          >
            {batch.batch}
          </h1>
          <span
            style={{
              display: 'inline-flex',
              alignSelf: 'flex-start',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 9px',
              ...chipStyle(batch.state),
              font: '500 13px/1.2 var(--font-body)',
            }}
          >
            <span
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: 'currentColor',
              }}
            />
            {said(batch.state)}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {step !== null && (
            <button
              type="button"
              onClick={() => {
                if ((step.off ?? '') === '') run(step.run, step.l);
              }}
              disabled={(step.off ?? '') !== ''}
              title={step.off ?? ''}
              style={{
                height: 'var(--ctl-h)',
                padding: '0 16px',
                border: '1px solid var(--primary)',
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                font: '500 14.5px/1 var(--font-body)',
                opacity: (step.off ?? '') === '' ? 1 : 0.45,
              }}
            >
              {step.l}
            </button>
          )}
        </div>
      </header>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))',
          borderTop: '1px solid var(--line)',
          borderLeft: '1px solid var(--line)',
        }}
      >
        {[
          [
            'Departed',
            batch.dispatchedAt === null
              ? `planned ${day(batch.departureDate)}`
              : day(batch.dispatchedAt),
          ],
          ['Arrived', batch.arrivedAt === null ? 'not yet' : day(batch.arrivedAt)],
          ['Pieces', String(batch.lineCount)],
          ['Freight', rupees(batch.freightMinor)],
        ].map(([k, v]) => (
          <div
            key={k}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '5px',
              padding: '10px 14px',
              background: 'var(--surface)',
              borderRight: '1px solid var(--line)',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <span
              style={{
                font: '500 10.5px/1.2 var(--font-code)',
                letterSpacing: '.1em',
                textTransform: 'uppercase',
                color: 'var(--text-3)',
              }}
            >
              {k}
            </span>
            <span style={{ font: '500 15px/1.3 var(--font-code)' }}>{v}</span>
          </div>
        ))}
      </div>
      {said_ !== null && (
        <Notice tone={said_.tone} title={said_.title} code={said_.code} refNo={said_.refNo} />
      )}
      {here && (
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            padding: 'var(--card-pad)',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '8px',
            }}
          >
            <SectionTitle>Arrival and reconciliation</SectionTitle>
            <span
              style={{ font: '500 20px/1 var(--font-code)' }}
            >{`${String(batch.booked)} / ${String(batch.lineCount)}`}</span>
          </div>
          <div style={{ height: '10px', background: 'var(--sunken)' }}>
            <div style={{ height: '100%', width: `${String(pct)}%`, background: 'var(--trust)' }} />
          </div>
          {notScanned.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  font: '500 13px/1.3 var(--font-body)',
                  color: 'var(--text-2)',
                  marginRight: '4px',
                }}
              >
                Not yet scanned
              </span>
              {notScanned.map((l) => (
                <span
                  key={l.line}
                  style={{
                    padding: '5px 8px',
                    background: 'var(--st-wait-bg)',
                    color: 'var(--st-wait-fg)',
                    font: '500 12.5px/1 var(--font-code)',
                  }}
                >
                  {short(l.piece)}
                </span>
              ))}
            </div>
          )}
          <A
            href={`/intake?batch=${batch.batch}`}
            style={{
              alignSelf: 'flex-start',
              minHeight: '44px',
              display: 'flex',
              alignItems: 'center',
              font: '500 14.5px/1 var(--font-body)',
            }}
          >
            Continue intake scan →
          </A>
        </section>
      )}
      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '8px',
          }}
        >
          <SectionTitle>Discrepancies</SectionTitle>
          <span style={{ font: '400 12.5px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
            Resolving one needs a second person.
          </span>
        </div>
        <DataTable
          label="Discrepancies"
          cols={[
            { k: 'k', l: 'Kind' },
            { k: 'w', l: 'Line or piece' },
            { k: 'r', l: 'Reason' },
            { k: 'o', l: 'Owner' },
            { k: 'due', l: 'Due by (IST)' },
            { k: 'st', l: 'State' },
            { k: 'loss', l: 'Loss', al: 'right' },
            { k: 'x', l: '', al: 'right' },
          ]}
          rows={dRows}
          emptyTitle="No discrepancies on this batch."
          minW="980px"
        />
      </section>
      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '8px',
          }}
        >
          <SectionTitle>Manifest</SectionTitle>
          <span style={{ font: '400 12.5px/1.4 var(--font-code)', color: 'var(--text-3)' }}>
            {`${batch.sealedAt === null ? 'open' : 'fixed since sealed'} · ${String(batch.lines.length)} ${batch.lines.length === 1 ? 'line' : 'lines'}`}
          </span>
        </div>
        <DataTable
          label="Manifest"
          cols={[
            { k: 'p', l: 'Piece' },
            { k: 'a', l: 'Artisan' },
            { k: 'k', l: 'Line kind' },
            { k: 'wt', l: 'Declared', al: 'right' },
            { k: 'rc', l: 'Paper receipt' },
            { k: 'o', l: 'Outcome' },
          ]}
          rows={mRows}
          emptyTitle="Nothing is on this batch yet."
          minW="860px"
          foot={`Showing ${String(mRows.length)} of ${String(batch.lines.length)} lines`}
        />
        {batch.state === 'open' && <AddLine batch={batch} onAdded={loaded.reload} />}
      </section>
    </Main>
  );
}

/**
 * A piece handed over in the village, against its signed paper receipt (DM-08 §05). The design has no
 * form for it; this one is built from its fields, in its style (decision 0080).
 */
function AddLine({ batch, onAdded }: { readonly batch: Batch; readonly onAdded: () => void }) {
  const candidates = useLoad(
    () => call('travelCandidates', { batch: batch.batch }),
    [batch.batch, batch.lines.length],
  );
  const [piece, setPiece] = useState('');
  const [weight, setWeight] = useState('');
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState<{ title: string; code: string } | null>(null);
  const chosen = piece === '' ? (candidates.data?.[0]?.piece ?? '') : piece;
  const field = {
    height: 'var(--ctl-h)',
    boxSizing: 'border-box' as const,
    padding: '0 10px',
    border: '1px solid var(--line-strong)',
    background: 'var(--surface)',
    font: '400 14px/1 var(--font-body)',
    color: 'var(--text)',
  };
  return (
    <form
      aria-label="Add a piece to the manifest"
      onSubmit={(event) => {
        event.preventDefault();
        call('addLine', {
          batch: batch.batch,
          line: uuidV7(),
          piece: chosen,
          weightG: Number(weight),
          receiptRef: receipt.trim(),
        })
          .then(() => {
            setWeight('');
            setReceipt('');
            setPiece('');
            setError(null);
            onAdded();
          })
          .catch((failure: unknown) => {
            const p = problemOf(failure);
            setError({ title: p.title, code: p.code });
          });
      }}
      style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'flex-end' }}
    >
      <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', flex: '2 1 240px' }}>
        <span style={{ font: '500 12.5px/1.3 var(--font-body)', color: 'var(--text-2)' }}>
          Piece handed over
        </span>
        <select
          value={chosen}
          onChange={(event) => {
            setPiece(event.currentTarget.value);
          }}
          style={field}
        >
          {(candidates.data ?? []).map((c) => (
            <option key={c.piece} value={c.piece}>
              {`${short(c.piece)} · ${c.title ?? c.craftName ?? ''}`}
            </option>
          ))}
        </select>
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', flex: '1 1 120px' }}>
        <span style={{ font: '500 12.5px/1.3 var(--font-body)', color: 'var(--text-2)' }}>
          Declared (g)
        </span>
        <input
          inputMode="numeric"
          value={weight}
          onChange={(event) => {
            setWeight(event.currentTarget.value.replace(/\D/g, ''));
          }}
          style={field}
        />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', flex: '1 1 160px' }}>
        <span style={{ font: '500 12.5px/1.3 var(--font-body)', color: 'var(--text-2)' }}>
          Paper receipt
        </span>
        <input
          value={receipt}
          maxLength={100}
          onChange={(event) => {
            setReceipt(event.currentTarget.value);
          }}
          style={{ ...field, font: '400 14px/1 var(--font-code)' }}
        />
      </label>
      <button
        type="submit"
        disabled={chosen === '' || weight === '' || receipt.trim() === ''}
        style={{
          height: 'var(--ctl-h)',
          padding: '0 16px',
          border: '0',
          background: 'var(--primary)',
          color: 'var(--on-primary)',
          font: '500 14.5px/1 var(--font-body)',
        }}
      >
        Add to the manifest
      </button>
      {error !== null && (
        <div style={{ flex: '1 1 100%' }}>
          <Notice tone="error" title={error.title} code={error.code} />
        </div>
      )}
    </form>
  );
}
