import type { OpsOutput } from '@kalakar/contracts/ops';
import { useRef, useState } from 'react';
import { call, problemOf } from '../api.js';
import { feedback, istTime, scanCode, short, uuidV7 } from '../kh.js';
import { Head, Main, SectionTitle, useLoad } from '../page.js';
import { DataTable, Notice, ScanBar, ScanResult, type Fact, type Row } from '../parts.js';
import { useDesk } from '../shell.js';

// Hub Dispatch.dc.html: a packed piece handed over (tasks 2.14, 2.20). A courier's label comes from
// the shipping aggregator (task 2.07), not chosen yet: until then a piece is handed to whoever
// collects it, and the console says so rather than show a label it cannot print.
type Piece = NonNullable<OpsOutput<'scan'>>;
interface Said {
  readonly tone: 'ok' | 'bad' | 'wait';
  readonly kicker: string;
  readonly title: string;
  readonly line?: string;
  readonly facts?: readonly Fact[];
  readonly code?: string;
  readonly refNo?: string;
}
const titleOf = (piece: Piece) => piece.title ?? piece.craftName ?? short(piece.piece);

export function Dispatch() {
  const { hub, refresh } = useDesk();
  const [current, setCurrent] = useState<Piece | null>(null);
  const [by, setBy] = useState('');
  const [error, setError] = useState<readonly [string, string] | null>(null);
  const [result, setResult] = useState<Said | null>(null);
  const [revision, setRevision] = useState(0);
  const dispatch = useRef(uuidV7());
  const floor = useLoad(
    () => call('floor', { hub: hub.hub }),
    [hub.hub, revision],
    (all) => !all.some(({ held }) => held?.next === 'dispatch'),
  );
  const queue = (floor.data ?? []).filter(({ held }) => held?.next === 'dispatch');
  const pick = (piece: Piece) => {
    dispatch.current = uuidV7();
    setCurrent(piece);
    setBy('');
    setError(null);
    setResult(null);
  };
  const scan = (typed: string) => {
    void call('scan', { code: scanCode(typed) }).then((found) => {
      if (found?.held?.next !== 'dispatch') {
        feedback('bad');
        setCurrent(null);
        setResult(
          found === null
            ? {
                tone: 'bad',
                kicker: 'Not found',
                title: 'No piece has this tag.',
                code: 'PIECE.TAG_NOT_FOUND',
              }
            : {
                tone: 'bad',
                kicker: 'Not packed yet',
                title: `${titleOf(found)} isn’t in the dispatch queue.`,
                line: 'Only packed pieces can be dispatched. Pack it first.',
                code: 'HUB.NOT_PACKED',
              },
        );
        return;
      }
      feedback('ok');
      pick(found);
    });
  };
  const handover = () => {
    if (current === null) return;
    if (by.trim() === '') {
      feedback('bad');
      setError(['Record who at the courier received it.', 'HUB.BAD_ENTRY']);
      return;
    }
    call('dispatch', {
      dispatch: dispatch.current,
      piece: current.piece,
      parcel: null,
      handedOverTo: by.trim(),
    })
      .then((sent) => {
        feedback('ok');
        refresh();
        setRevision((n) => n + 1);
        setCurrent(null);
        setResult({
          tone: 'ok',
          kicker: `Dispatched · ${istTime(sent.held?.dispatched?.dispatchedAt ?? new Date())} IST`,
          title: `${titleOf(sent)} is with the courier.`,
          facts: [
            { k: 'Piece', v: short(sent.piece) },
            { k: 'Received by', v: by.trim() },
          ],
        });
      })
      .catch((failure: unknown) => {
        feedback('bad');
        const p = problemOf(failure);
        setError([p.title, [p.code, short(p.ref)].filter(Boolean).join(' · ')]);
      });
  };
  const rows: Row[] = queue.map((p) => ({
    key: p.piece,
    hi: p.piece === current?.piece,
    cells: {
      w: { t: 'id', v: p.piece, sub: titleOf(p) },
      o: { t: 'mono', v: '—' },
      pin: { t: 'mono', v: '—' },
      wt: {
        t: 'mono',
        v:
          p.held?.packed === null || p.held === null
            ? '—'
            : `${String(p.held.packed.grossWeightG)} g`,
      },
      x: {
        t: 'acts',
        acts: [
          {
            label: 'Dispatch',
            kind: 'primary',
            on: () => {
              pick(p);
            },
          },
        ],
      },
    },
  }));
  return (
    <Main label="Hub · Dispatch and labels" gap="16px">
      <Head kicker="Floor · handover to the courier" title="Dispatch and labels" />
      <ScanBar label="Scan the parcel’s piece tag" onScan={scan} />
      {result !== null && (
        <ScanResult
          tone={result.tone}
          kicker={result.kicker}
          title={result.title}
          {...(result.line === undefined ? {} : { line: result.line })}
          {...(result.facts === undefined ? {} : { facts: result.facts })}
          {...(result.code === undefined ? {} : { code: result.code })}
          {...(result.refNo === undefined ? {} : { refNo: result.refNo })}
        />
      )}
      {current !== null && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
          <section
            style={{
              flex: '1 1 340px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              padding: 'var(--card-pad)',
              background: 'var(--surface)',
              border: '2px solid var(--text)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span
                style={{
                  font: '500 11px/1.2 var(--font-code)',
                  letterSpacing: '.1em',
                  textTransform: 'uppercase',
                  color: 'var(--text-3)',
                }}
              >
                Packed piece
              </span>
              <span style={{ font: '600 19px/1.3 var(--font-body)' }}>{titleOf(current)}</span>
              <span style={{ font: '400 13px/1.3 var(--font-code)', color: 'var(--text-2)' }}>
                {short(current.piece)}
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto minmax(0,1fr)',
                gap: '8px 14px',
                font: '400 14px/1.4 var(--font-body)',
              }}
            >
              <span style={{ color: 'var(--text-3)' }}>Courier</span>
              <span>—</span>
              <span style={{ color: 'var(--text-3)' }}>AWB</span>
              <span style={{ font: '500 15px/1.4 var(--font-code)' }}>—</span>
              <span style={{ color: 'var(--text-3)' }}>Gross</span>
              <span style={{ font: '500 14px/1.4 var(--font-code)' }}>
                {current.held?.packed === null || current.held === null
                  ? '—'
                  : `${String(current.held.packed.grossWeightG)} g`}
              </span>
            </div>
            <button
              type="button"
              disabled
              style={{
                height: 'var(--ctl-xl)',
                border: '2px solid var(--line-strong)',
                background: 'var(--surface)',
                color: 'var(--text)',
                font: '600 15.5px/1 var(--font-body)',
                opacity: 0.45,
              }}
            >
              Print label
            </button>
            <Notice
              tone="waiting"
              title="No courier label can be printed yet."
              line="Labels and tracking numbers come from the shipping aggregator, which isn’t chosen yet. Hand the piece to whoever collects it."
              code="LOGISTICS.NO_RATE_CARD"
            />
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ font: '500 13px/1.3 var(--font-body)', color: 'var(--text-2)' }}>
                Received by (courier staff ID on their app)
              </span>
              <input
                value={by}
                onChange={(event) => {
                  setBy(event.currentTarget.value);
                  setError(null);
                }}
                maxLength={200}
                placeholder="e.g. CA-RID-20931"
                className="kh-code"
                style={{
                  height: 'var(--ctl-xl)',
                  boxSizing: 'border-box',
                  padding: '0 12px',
                  border: `1.5px solid ${error !== null && by.trim() === '' ? 'var(--danger)' : 'var(--line-strong)'}`,
                  background: 'var(--bg)',
                  font: '500 17px/1 var(--font-code)',
                  color: 'var(--text)',
                  outline: 'none',
                }}
              />
            </label>
            <span style={{ font: '400 12.5px/1.4 var(--font-code)', color: 'var(--text-3)' }}>
              Dispatched at: set when you hand over · IST
            </span>
            {error !== null && <Notice tone="error" title={error[0]} code={error[1]} />}
            <button
              type="button"
              onClick={handover}
              style={{
                height: 'var(--ctl-xl)',
                border: '0',
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                font: '600 16px/1 var(--font-body)',
              }}
            >
              Hand over to the courier
            </button>
          </section>
        </div>
      )}
      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '10px',
          }}
        >
          <SectionTitle>Waiting for the courier</SectionTitle>
          <span style={{ font: '400 12.5px/1.3 var(--font-code)', color: 'var(--text-3)' }}>
            {`${String(queue.length)} ${queue.length === 1 ? 'parcel' : 'parcels'}`}
          </span>
        </div>
        <DataTable
          label="Waiting for the courier"
          cols={[
            { k: 'w', l: 'Parcel' },
            { k: 'o', l: 'Order' },
            { k: 'pin', l: 'Pincode' },
            { k: 'wt', l: 'Gross', al: 'right' },
            { k: 'x', l: '', al: 'right' },
          ]}
          rows={rows}
          state={floor.state}
          errCode={floor.code}
          errRef={floor.refNo}
          onRetry={floor.reload}
          emptyTitle="Nothing is waiting for dispatch."
          minW="720px"
        />
      </section>
    </Main>
  );
}
