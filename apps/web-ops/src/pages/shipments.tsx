import { useState } from 'react';
import { call } from '../api.js';
import { dayTime, said, short } from '../kh.js';
import { Head, Main, useLoad } from '../page.js';
import { DataTable, Notice, type Row } from '../parts.js';
import { useDesk } from '../shell.js';

// Hub Shipments.dc.html: parcels and what couriers said of them (tasks 2.03 to 2.05; DM-08 §08 to
// §11). Nothing personal: a parcel is its courier, its number and its pincode.
const STUCK_MS = 72 * 3_600_000;
const MOVING = ['handed_over', 'in_transit'];

export function Shipments() {
  useDesk();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState('');
  const loaded = useLoad(() => call('shipments', null), []);
  const all = loaded.data ?? [];
  const now = Date.now();
  const lastSeen = (s: (typeof all)[number]) => s.timeline.at(-1)?.occurredAt ?? s.labelledAt;
  const stuck = (s: (typeof all)[number]) =>
    MOVING.includes(s.status) && now - Date.parse(lastSeen(s)) > STUCK_MS;
  const lost = all.filter(({ status }) => status === 'lost');
  const late = all.filter(stuck);
  const typed = q.trim().toUpperCase();
  const shown = all.filter(
    (s) =>
      typed === '' || s.awb.toUpperCase().includes(typed) || s.owner.toUpperCase().includes(typed),
  );
  const selected = shown.find(({ consignment }) => consignment === chosen) ?? shown[0];
  const rows: Row[] = shown.map((s) => ({
    key: s.consignment,
    hi: s.status === 'lost' || stuck(s),
    open: () => {
      setChosen(s.consignment);
    },
    cells: {
      awb: { t: 'mono', v: s.awb },
      c: s.courier,
      o: { t: 'id', v: s.owner },
      pin: { t: 'mono', v: s.destinationPincode },
      w: {
        t: 'mono',
        v: `${(s.chargeableWeightG / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg`,
      },
      st: { t: 'chip', v: stuck(s) ? 'stuck' : said(s.status) },
      u: { t: 'mono', v: dayTime(lastSeen(s)) },
    },
  }));
  const attention = lost.length + late.length;
  return (
    <Main label="Hub · Shipments" gap="16px">
      <Head
        kicker="Follow-up · tracking from the aggregator"
        title="Shipments"
        aside={
          <input
            value={q}
            onChange={(event) => {
              setQ(event.currentTarget.value);
            }}
            placeholder="AWB or order"
            aria-label="Find a shipment"
            className="kh-input"
            style={{
              width: 'min(280px,100%)',
              height: 'var(--ctl-h)',
              boxSizing: 'border-box',
              padding: '0 12px',
              border: '1px solid var(--line-strong)',
              background: 'var(--surface)',
              font: '400 14px/1 var(--font-code)',
              color: 'var(--text)',
              outline: 'none',
            }}
          />
        }
      />
      {attention > 0 && (
        <Notice
          tone="error"
          title={`${String(attention)} ${attention === 1 ? 'shipment needs' : 'shipments need'} attention: ${[
            lost.length > 0 ? `${String(lost.length)} lost` : '',
            late.length > 0 ? `${String(late.length)} with no update for 72 hours` : '',
          ]
            .filter(Boolean)
            .join(', ')}.`}
          line="Open one to see its events. A person ends a lost or returned parcel."
          code={[late.length > 0 ? 'SHIP.STUCK' : '', lost.length > 0 ? 'SHIP.LOST' : '']
            .filter(Boolean)
            .join(' · ')}
        />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section style={{ flex: '1.6 1 480px', minWidth: '0' }}>
          <DataTable
            label="Shipments"
            cols={[
              { k: 'awb', l: 'AWB' },
              { k: 'c', l: 'Courier' },
              { k: 'o', l: 'Piece or order' },
              { k: 'pin', l: 'Pincode' },
              { k: 'w', l: 'Chargeable', al: 'right' },
              { k: 'st', l: 'Latest status' },
              { k: 'u', l: 'Last update', ph: false },
            ]}
            rows={rows}
            state={loaded.state === 'error' || loaded.state === 'loading' ? loaded.state : 'ready'}
            errCode={loaded.code}
            errRef={loaded.refNo}
            onRetry={loaded.reload}
            emptyTitle={
              all.length === 0 ? 'No parcel has been labelled yet.' : 'No shipments match.'
            }
            {...(all.length === 0
              ? { emptyLine: 'Labels come from the shipping aggregator, which isn’t chosen yet.' }
              : {})}
            minW="860px"
          />
        </section>
        {selected !== undefined && (
          <section
            style={{
              flex: '1 1 300px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              padding: 'var(--card-pad)',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span
                style={{
                  font: '500 10.5px/1.2 var(--font-code)',
                  letterSpacing: '.1em',
                  textTransform: 'uppercase',
                  color: 'var(--text-3)',
                }}
              >
                AWB · {selected.courier}
              </span>
              <span style={{ font: '600 20px/1.2 var(--font-code)' }}>{selected.awb}</span>
              <span style={{ font: '400 13px/1.35 var(--font-body)', color: 'var(--text-2)' }}>
                {`${short(selected.owner)} · to ${selected.destinationPincode}`}
              </span>
            </div>
            <ol style={{ margin: '0', padding: '0', listStyle: 'none', position: 'relative' }}>
              {selected.timeline.map((e, i) => {
                const lastOne = i === selected.timeline.length - 1;
                const colour = e.status === 'lost' ? 'var(--danger)' : 'var(--trust)';
                return (
                  <li
                    key={`${e.occurredAt}-${e.status}`}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '20px minmax(0,1fr)',
                      gap: '10px',
                      padding: '8px 0',
                      borderBottom: '1px solid var(--line)',
                    }}
                  >
                    <span
                      style={{
                        width: '11px',
                        height: '11px',
                        marginTop: '4px',
                        boxSizing: 'border-box',
                        borderRadius: '50%',
                        border: `1.5px solid ${colour}`,
                        background: lastOne ? colour : 'transparent',
                      }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ font: '600 14.5px/1.35 var(--font-body)' }}>
                        {said(e.status)}
                        {e.outOfOrder ? ' · arrived late' : ''}
                      </span>
                      <span
                        style={{ font: '400 12.5px/1.4 var(--font-code)', color: 'var(--text-2)' }}
                      >
                        {`${e.place ?? '—'} · ${dayTime(e.occurredAt)}`}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
            <span style={{ font: '400 12px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
              Tracking events are never edited. The buyer’s address is on the courier’s label only.
            </span>
          </section>
        )}
      </div>
    </Main>
  );
}
