import { useState } from 'react';
import { call } from '../api.js';
import { day, feedback, istTime, said, scanCode } from '../kh.js';
import { Head, Main, SectionTitle } from '../page.js';
import { DataTable, ScanBar, ScanResult, type Row } from '../parts.js';
import { A, go } from '../router.js';
import { useDesk } from '../shell.js';

// Hub Today.dc.html: what the team should do now.
const AT_THE_DOOR = ['arrived', 'reconciling', 'disputed'];

const hoursAndMinutes = (from: string, now: number): string => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(from)) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${String(minutes)} min` : `${String(hours)} h ${String(minutes % 60)} min`;
};

/** Opens the piece a tag or an ID names, from any page; says so when none has it. */
export function useOpenPiece(): {
  readonly open: (typed: string) => void;
  readonly missed: boolean;
} {
  const [missed, setMissed] = useState(false);
  const open = (typed: string) => {
    void call('scan', { code: scanCode(typed) })
      .then((piece) => {
        if (piece === null) {
          feedback('bad');
          setMissed(true);
          return;
        }
        feedback('ok');
        go(`/pieces/${piece.piece}`);
      })
      .catch(() => {
        feedback('bad');
        setMissed(true);
      });
  };
  return { open, missed };
}

export function NotFoundCard() {
  return (
    <ScanResult
      tone="bad"
      kicker="Not found"
      title="No piece has this tag."
      line="Check the code, or type the piece ID. If the tag is unreadable, raise an unscannable-tag exception from Intake."
      code="PIECE.TAG_NOT_FOUND"
    />
  );
}

export function Today() {
  const { hub, today } = useDesk();
  const { open, missed } = useOpenPiece();
  const now = Date.now();
  const tile = (
    l: string,
    n: number,
    s: string,
    href: string,
    warn = false,
  ): { l: string; n: number; s: string; href: string; warn: boolean } => ({ l, n, s, href, warn });
  const batches = today?.batches ?? [];
  const door = batches.filter(({ state }) => AT_THE_DOOR.includes(state));
  const reconcile = door.map((b) =>
    b.state === 'disputed'
      ? `${b.clusterName} disputed`
      : `${b.clusterName} (${String(Math.max(0, b.lineCount - b.booked))} not scanned)`,
  );
  const tiles =
    today === null
      ? []
      : [
          tile(
            'Waiting for intake',
            today.waiting.intake,
            door.length === 0
              ? 'No batch at the door'
              : `${String(door.length)} ${door.length === 1 ? 'batch' : 'batches'} arrived · ${door
                  .slice(0, 1)
                  .map((b) => `${b.clusterName} ${String(b.booked)}/${String(b.lineCount)}`)
                  .join('')}`,
            '/intake',
          ),
          tile(
            'Waiting for QC',
            today.waiting.inspect,
            today.oldestInspect === null
              ? 'Nothing waiting'
              : `Oldest waiting ${hoursAndMinutes(today.oldestInspect, now)}`,
            '/qc',
          ),
          tile('Waiting to pack', today.waiting.pack, 'All passed QC', '/packing'),
          tile(
            'Waiting for dispatch',
            today.waiting.dispatch,
            'Packed, waiting for a courier',
            '/dispatch',
          ),
          tile(
            'Open exceptions',
            today.exceptions.open,
            today.exceptions.open === 0
              ? 'None open'
              : `${String(today.exceptions.overdue)} overdue · oldest ${
                  today.exceptions.oldest === null
                    ? ''
                    : `${String(Math.floor((now - Date.parse(today.exceptions.oldest)) / 3_600_000))} h`
                }`,
            '/exceptions',
            today.exceptions.overdue > 0,
          ),
          tile(
            'To reconcile',
            door.length,
            reconcile.length === 0 ? 'Nothing to reconcile' : reconcile.join(' · '),
            '/batches',
          ),
        ];
  const weekday = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  }).format(now);
  const rows: Row[] = batches.map((b) => {
    const moving = b.state === 'in_transit' || b.state === 'dispatched';
    return {
      key: b.batch,
      open: () => {
        go(`/batches/${b.batch}`);
      },
      cells: {
        id: { t: 'id', v: b.batch },
        c: b.clusterName,
        st: { t: 'chip', v: said(b.state), sub: moving ? `left ${day(b.dispatchedAt)}` : '' },
        p: { t: 'mono', v: moving ? '—' : `${String(b.booked)} / ${String(b.lineCount)}` },
        x: {
          t: 'acts',
          acts: moving
            ? []
            : [
                {
                  label: b.booked > 0 ? 'Continue intake' : 'Start intake',
                  kind: 'primary',
                  on: () => {
                    go(`/intake?batch=${b.batch}`);
                  },
                },
              ],
        },
      },
    };
  });
  return (
    <Main label="Hub · Today">
      <Head
        kicker={`${hub.name} · ${weekday}, ${day(new Date(now))}`}
        title="Today"
        aside={
          <span style={{ font: '400 12.5px/1.4 var(--font-code)', color: 'var(--text-3)' }}>
            updated {istTime(now)} IST
          </span>
        }
      />
      <ScanBar label="Scan any tag to open the piece" onScan={open} />
      {missed && <NotFoundCard />}
      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <SectionTitle>Waiting now</SectionTitle>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill,minmax(min(160px,44%),1fr))',
            gap: '8px',
          }}
        >
          {tiles.map((t) => (
            <A
              key={t.l}
              href={t.href}
              className="kh-tile"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                minHeight: '120px',
                padding: '14px',
                boxSizing: 'border-box',
                background: t.warn ? 'var(--st-bad-bg)' : 'var(--surface)',
                border: `1px solid ${t.warn ? 'var(--st-bad-fg)' : 'var(--line)'}`,
                color: 'var(--text)',
              }}
            >
              <span style={{ font: '500 14px/1.3 var(--font-body)', color: 'var(--text-2)' }}>
                {t.l}
              </span>
              <span
                style={{
                  font: '500 38px/1 var(--font-code)',
                  color: t.warn ? 'var(--st-bad-fg)' : 'var(--text)',
                }}
              >
                {t.n}
              </span>
              <span
                style={{
                  marginTop: 'auto',
                  font: '400 12.5px/1.35 var(--font-body)',
                  color: t.warn ? 'var(--st-bad-fg)' : 'var(--text-3)',
                }}
              >
                {t.s}
              </span>
            </A>
          ))}
        </div>
      </section>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'var(--sec-gap)',
          alignItems: 'flex-start',
        }}
      >
        <section
          style={{
            flex: '1.6 1 460px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '10px',
            }}
          >
            <SectionTitle>Batches today</SectionTitle>
            <A
              href="/batches"
              style={{ font: '500 14px/1 var(--font-body)', whiteSpace: 'nowrap' }}
            >
              All batches →
            </A>
          </div>
          <DataTable
            label="Batches today"
            cols={[
              { k: 'id', l: 'Batch', w: '180px' },
              { k: 'c', l: 'Cluster' },
              { k: 'st', l: 'State' },
              { k: 'p', l: 'Scanned', al: 'right' },
              { k: 'x', l: '', al: 'right' },
            ]}
            rows={rows}
            state={today === null ? 'loading' : 'ready'}
            emptyTitle="No batches arrive today."
            minW="620px"
          />
        </section>
        <section
          style={{
            flex: '1 1 300px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '10px',
            }}
          >
            <SectionTitle>Supply lots expiring soon</SectionTitle>
            <A
              href="/supplies"
              style={{ font: '500 14px/1 var(--font-body)', whiteSpace: 'nowrap' }}
            >
              Supplies →
            </A>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid var(--line)',
              background: 'var(--surface)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                padding: '12px 14px',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' }}>
                <span style={{ font: '500 14.5px/1.3 var(--font-body)' }}>
                  No supply lots are recorded yet
                </span>
                <span style={{ font: '400 12px/1.3 var(--font-code)', color: 'var(--text-3)' }}>
                  Lots are counted here once corporate orders begin
                </span>
              </span>
            </div>
          </div>
        </section>
      </div>
    </Main>
  );
}
