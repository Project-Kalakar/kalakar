import type { OpsOutput } from '@kalakar/contracts/ops';
import { useEffect, useRef, useState } from 'react';
import { call, problemOf } from '../api.js';
import { dayTime, feedback, istTime, said, scanCode, short, uuidV7 } from '../kh.js';
import { Head, Main, SectionTitle, useLoad } from '../page.js';
import { DataTable, Notice, ScanBar, ScanResult, type Fact, type Row } from '../parts.js';
import { go, useLocation } from '../router.js';
import { useDesk } from '../shell.js';

// Hub Intake.dc.html: the arrival bench, used piece after piece (task 2.19).
type Piece = NonNullable<OpsOutput<'scan'>>;
type Batch = OpsOutput<'batch'>;
type How = 'cluster_batch' | 'direct_drop' | 'courier_return' | 'corporate_component';
type Condition = 'sound' | 'damaged' | 'wrong_item';
const HOW: readonly (readonly [How, string])[] = [
  ['cluster_batch', 'Cluster batch'],
  ['direct_drop', 'Dropped directly'],
  ['courier_return', 'Courier return'],
  ['corporate_component', 'Corporate component'],
];
const CONDITIONS: readonly (readonly [Condition, string, 'ok' | 'bad'])[] = [
  ['sound', 'Sound', 'ok'],
  ['damaged', 'Damaged', 'bad'],
  ['wrong_item', 'Wrong item', 'bad'],
];
const AT_THE_DOOR = ['arrived', 'reconciling', 'disputed'];
const DAY_MS = 86_400_000;

interface Result {
  readonly tone: 'ok' | 'bad' | 'wait';
  readonly kicker: string;
  readonly title: string;
  readonly line?: string;
  readonly facts?: readonly Fact[];
  readonly code?: string;
  readonly refNo?: string;
  readonly primary?: string;
  readonly go?: () => void;
}
interface Logged {
  readonly key: string;
  readonly piece: string;
  readonly title: string;
  readonly craft: string;
  readonly outcome: string;
  readonly bin: string;
  readonly at: number;
}

const titleOf = (piece: Piece) => piece.title ?? piece.craftName ?? short(piece.piece);

export function Intake() {
  const { hub, refresh } = useDesk();
  const at = useLocation();
  const batches = useLoad(() => call('batches', { clusterId: null }), []);
  const door = (batches.data ?? []).filter(({ state }) => AT_THE_DOOR.includes(state));
  const [chosen, setChosen] = useState(at.searchParams.get('batch') ?? '');
  const batchRef = door.some(({ batch }) => batch === chosen) ? chosen : (door[0]?.batch ?? '');
  const [batch, setBatch] = useState<Batch | null>(null);
  const [how, setHow] = useState<How>('cluster_batch');
  const [piece, setPiece] = useState<Piece | null>(null);
  const [scannedAt, setScannedAt] = useState(0);
  const [condition, setCondition] = useState<Condition>('sound');
  const [note, setNote] = useState('');
  const [bin, setBin] = useState('');
  const [error, setError] = useState<{ title: string; code: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [log, setLog] = useState<readonly Logged[]>([]);
  const [busy, setBusy] = useState(false);
  const intake = useRef(uuidV7());
  const bins = useLoad(() => call('bins', { hub: hub.hub }), [hub.hub, log.length]);
  const codes = useLoad(() => call('codes', null), []);

  useEffect(() => {
    if (batchRef === '') {
      setBatch(null);
      return;
    }
    let live = true;
    void call('batch', { batch: batchRef }).then((found) => {
      if (live) setBatch(found);
    });
    return () => {
      live = false;
    };
  }, [batchRef, log.length]);

  const lineOf = (of: Piece | null) =>
    of === null || batch === null ? undefined : batch.lines.find(({ piece: p }) => p === of.piece);
  const line = lineOf(piece);
  const apart = condition !== 'sound';
  const usable = (bins.data ?? []).filter(
    (b) =>
      b.active && b.holds < b.capacity && (apart ? b.zone === 'quarantine' : b.zone === 'intake'),
  );
  const binChosen = usable.some(({ bin: b }) => b === bin) ? bin : (usable[0]?.bin ?? '');

  const raiseUnscannable = (raw: string) => {
    const typed = scanCode(raw);
    const exception = uuidV7();
    const dueAt = new Date(Date.now() + 2 * DAY_MS).toISOString();
    void call('raiseException', {
      exception,
      hub: hub.hub,
      kind: 'unscannable_tag',
      subject: typed.slice(0, 100),
      detail: `A tag that does not read was scanned at intake as ${typed.slice(0, 80)}`,
      dueAt,
    })
      .then((raised) => {
        refresh();
        setResult({
          tone: 'wait',
          kicker: 'Exception raised',
          title: `Unscannable tag · owner: you · due ${dayTime(raised.dueAt)}`,
          code: raised.reasonCode,
          refNo: short(raised.exception),
        });
      })
      .catch((failure: unknown) => {
        const p = problemOf(failure);
        setResult({
          tone: 'bad',
          kicker: 'Not raised',
          title: p.title,
          code: p.code,
          refNo: short(p.ref),
        });
      });
  };

  const scan = (typed: string) => {
    setResult(null);
    void call('scan', { code: scanCode(typed) })
      .then((found) => {
        if (found === null) {
          feedback('bad');
          setResult({
            tone: 'bad',
            kicker: 'Not found',
            title: 'No piece has this tag.',
            line: 'Check it against the tag, or type the piece ID. If the tag can’t be read, raise an exception so it gets a new tag.',
            code: 'PIECE.TAG_NOT_FOUND',
            primary: 'Raise “unscannable tag”',
            go: () => {
              raiseUnscannable(typed);
            },
          });
          return;
        }
        if (found.held !== null) {
          feedback('wait');
          setResult({
            tone: 'wait',
            kicker: 'Already received',
            title: `${titleOf(found)} was received earlier.`,
            line: `A piece is received exactly once. It’s in bin ${found.held.bin.code}.`,
            facts: [
              { k: 'Piece', v: short(found.piece) },
              { k: 'Received', v: dayTime(found.held.receivedAt) },
            ],
            code: 'HUB.RECEIVED_ALREADY',
            primary: 'Open the piece',
            go: () => {
              go(`/pieces/${found.piece}`);
            },
          });
          return;
        }
        if (how === 'cluster_batch' && found.expected?.batch !== batchRef) {
          feedback('bad');
          const [code] = codes.data?.discrepancy ?? [];
          const facts = [
            { k: 'Piece', v: short(found.piece) },
            { k: 'Its cluster', v: found.clusterName ?? '—' },
          ];
          const where = batch === null ? 'this batch' : `the ${batch.clusterName} manifest`;
          if (code === undefined || batchRef === '') {
            setResult({
              tone: 'bad',
              kicker: 'Not on this batch',
              title: `${titleOf(found)} isn’t on ${where}.`,
              line: 'Set the piece aside in quarantine. No discrepancy reason is written yet, so it cannot be recorded here.',
              facts,
              code: 'LOGISTICS.CODE_UNKNOWN',
            });
            return;
          }
          void call('recordUnexpected', {
            batch: batchRef,
            found: found.piece,
            discrepancy: uuidV7(),
            reasonCode: code,
            dueAt: new Date(Date.now() + 2 * DAY_MS).toISOString(),
          })
            .then((updated) => {
              setBatch(updated);
              setLog((all) => [
                {
                  key: uuidV7(),
                  piece: found.piece,
                  title: titleOf(found),
                  craft: found.craftName ?? short(found.craft),
                  outcome: 'unexpected',
                  bin: '—',
                  at: Date.now(),
                },
                ...all,
              ]);
              setResult({
                tone: 'bad',
                kicker: 'Not on this batch',
                title: `${titleOf(found)} isn’t on ${where}.`,
                line: 'A discrepancy (unexpected) was recorded on this batch. Set the piece aside in quarantine until it’s resolved.',
                facts,
                code: 'LOGISTICS.UNEXPECTED',
                primary: 'Next scan',
                go: () => {
                  setResult(null);
                },
              });
            })
            .catch((failure: unknown) => {
              const p = problemOf(failure);
              setResult({
                tone: 'bad',
                kicker: 'Not recorded',
                title: p.title,
                code: p.code,
                refNo: short(p.ref),
              });
            });
          return;
        }
        feedback('ok');
        intake.current = uuidV7();
        setScannedAt(Date.now());
        setPiece(found);
        setCondition('sound');
        setNote('');
        setError(null);
      })
      .catch((failure: unknown) => {
        feedback('bad');
        const p = problemOf(failure);
        setResult({
          tone: 'bad',
          kicker: 'Not read',
          title: p.title,
          code: p.code,
          refNo: short(p.ref),
        });
      });
  };

  const receive = () => {
    if (piece === null) return;
    if (apart && note.trim() === '') {
      feedback('bad');
      setError({ title: 'Damaged or wrong items need a note.', code: 'HUB.BAD_ENTRY' });
      return;
    }
    if (binChosen === '') {
      setError({ title: 'No bin here has room: add one in Bins.', code: 'HUB.BIN_FULL' });
      return;
    }
    const arrival =
      how === 'cluster_batch' && line !== undefined
        ? { kind: 'cluster_batch' as const, batch: batchRef, line: line.line }
        : {
            kind: how === 'courier_return' ? ('courier_return' as const) : ('direct_drop' as const),
          };
    const binCode = usable.find(({ bin: b }) => b === binChosen)?.code ?? '';
    setBusy(true);
    call('receive', {
      intake: intake.current,
      hub: hub.hub,
      piece: piece.piece,
      bin: binChosen,
      arrival,
      condition,
      conditionNote: apart ? note.trim() : null,
      tagged: true,
      device: { occurredAt: new Date(scannedAt).toISOString(), clockAt: new Date().toISOString() },
    })
      .then((received) => {
        feedback(apart ? 'wait' : 'ok');
        refresh();
        setLog((all) => [
          {
            key: intake.current,
            piece: received.piece,
            title: titleOf(received),
            craft: received.craftName ?? short(received.craft),
            outcome: apart ? (condition === 'wrong_item' ? 'misidentified' : 'damaged') : 'matched',
            bin: binCode,
            at: Date.now(),
          },
          ...all,
        ]);
        setResult({
          tone: apart ? 'wait' : 'ok',
          kicker: apart ? 'Received with a problem' : 'Received',
          title: `${titleOf(received)} → ${binCode}`,
          line: apart
            ? 'It was put on the exception queue. Quarantine never feeds packing.'
            : 'Next: QC. Scan the next piece.',
          facts: [
            { k: 'Piece', v: short(received.piece) },
            { k: 'Condition', v: said(condition) },
            { k: 'Bin', v: binCode },
          ],
          ...(apart
            ? { code: `HUB.${condition === 'damaged' ? 'DAMAGE_ON_ARRIVAL' : 'INTAKE_MISMATCH'}` }
            : {}),
        });
        setPiece(null);
      })
      .catch((failure: unknown) => {
        feedback('bad');
        const p = problemOf(failure);
        setError({ title: p.title, code: [p.code, short(p.ref)].filter(Boolean).join(' · ') });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const received = batch?.booked ?? 0;
  const expected = batch?.lineCount ?? 0;
  const problems = batch?.discrepancies.length ?? 0;
  const rows: Row[] = log.map((l) => ({
    key: l.key,
    cells: {
      p: { t: 'id', v: l.piece, sub: l.title },
      c: l.craft,
      o: { t: 'chip', v: l.outcome },
      b: { t: 'mono', v: l.bin },
      t: { t: 'mono', v: istTime(l.at) },
    },
  }));
  const segment = (on: boolean) =>
    on
      ? { background: 'var(--primary)', color: 'var(--on-primary)' }
      : { background: 'var(--surface)', color: 'var(--text)' };
  const index = line === undefined || batch === null ? -1 : batch.lines.indexOf(line);
  return (
    <Main label="Hub · Intake scan" gap="16px">
      <Head
        kicker="Floor · arrival"
        title="Intake scan"
        aside={
          <select
            value={batchRef}
            onChange={(event) => {
              setChosen(event.currentTarget.value);
              setPiece(null);
              setResult(null);
            }}
            aria-label="Batch"
            style={{
              minWidth: 'min(320px,100%)',
              height: 'var(--ctl-h)',
              padding: '0 10px',
              border: '1px solid var(--text)',
              background: 'var(--surface)',
              font: '500 14px/1 var(--font-body)',
              color: 'var(--text)',
            }}
          >
            {door.length === 0 && <option value="">No batch at the door</option>}
            {door.map((b) => (
              <option key={b.batch} value={b.batch}>
                {`${b.clusterName} · ${short(b.batch)} · ${said(b.state)}`}
              </option>
            ))}
          </select>
        }
      />
      <div
        role="radiogroup"
        aria-label="How it arrived"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))',
          border: '1px solid var(--line-strong)',
        }}
      >
        {HOW.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={how === k}
            disabled={k === 'corporate_component'}
            title={
              k === 'corporate_component'
                ? 'Corporate components arrive with corporate orders, not built yet'
                : ''
            }
            onClick={() => {
              setHow(k);
              setPiece(null);
              setResult(null);
            }}
            style={{
              minHeight: 'var(--ctl-h)',
              padding: '6px 10px',
              border: '0',
              ...segment(how === k),
              font: '500 14px/1.2 var(--font-body)',
              opacity: k === 'corporate_component' ? 0.45 : 1,
            }}
          >
            {l}
          </button>
        ))}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3,minmax(0,1fr))',
          border: '1px solid var(--line)',
          background: 'var(--surface)',
        }}
      >
        {[
          ['Received', received, 'var(--st-ok-fg)'],
          ['Expected', expected, 'var(--text)'],
          ['Problems', problems, problems > 0 ? 'var(--st-bad-fg)' : 'var(--text)'],
        ].map(([l, v, c]) => (
          <div
            key={String(l)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              padding: '10px 14px',
              borderRight: '1px solid var(--line)',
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
              {l}
            </span>
            <span style={{ font: '500 30px/1 var(--font-code)', color: String(c) }}>{v}</span>
          </div>
        ))}
      </div>
      <div style={{ height: '6px', background: 'var(--sunken)' }}>
        <div
          style={{
            height: '100%',
            width: `${String(expected === 0 ? 0 : Math.min(100, (received / expected) * 100))}%`,
            background: 'var(--trust)',
            transition: 'width var(--dur-base) var(--ease-out)',
          }}
        />
      </div>
      {piece === null ? (
        <>
          <ScanBar onScan={scan} />
          {result !== null && (
            <ScanResult
              tone={result.tone}
              kicker={result.kicker}
              title={result.title}
              {...(result.line === undefined ? {} : { line: result.line })}
              {...(result.facts === undefined ? {} : { facts: result.facts })}
              {...(result.code === undefined ? {} : { code: result.code })}
              {...(result.refNo === undefined ? {} : { refNo: result.refNo })}
              {...(result.primary === undefined ? {} : { primary: result.primary })}
              {...(result.go === undefined ? {} : { onPrimary: result.go })}
            />
          )}
        </>
      ) : (
        <>
          <ScanResult
            tone="ok"
            kicker={
              line === undefined
                ? `Not on a batch · ${HOW.find(([k]) => k === how)?.[1] ?? ''}`
                : `Matches its manifest line · line ${String(index + 1)} of ${String(batch?.lines.length ?? 0)}`
            }
            title={titleOf(piece)}
            facts={[
              { k: 'Piece', v: short(piece.piece) },
              { k: 'Craft', v: piece.craftName ?? short(piece.craft) },
              { k: 'Artisan', v: short(piece.artisan) },
              {
                k: 'Declared',
                v:
                  line === undefined
                    ? piece.weightG === null
                      ? '—'
                      : `${String(piece.weightG)} g`
                    : `${String(line.weightG)} g`,
              },
            ]}
          />
          <section
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              padding: 'var(--card-pad)',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
            }}
          >
            <span style={{ font: '600 16px/1.3 var(--font-body)' }}>1 · Condition on arrival</span>
            <div
              role="radiogroup"
              aria-label="Condition"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3,minmax(0,1fr))',
                gap: '8px',
              }}
            >
              {CONDITIONS.map(([k, l, tone]) => {
                const on = condition === k;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setCondition(k);
                      setError(null);
                    }}
                    style={{
                      height: 'var(--ctl-xl)',
                      border: `2px solid ${on ? `var(--st-${tone}-fg)` : 'var(--line-strong)'}`,
                      background: on ? `var(--st-${tone}-bg)` : 'var(--bg)',
                      color: on ? `var(--st-${tone}-fg)` : 'var(--text)',
                      font: '600 15.5px/1 var(--font-body)',
                    }}
                  >
                    {l}
                  </button>
                );
              })}
            </div>
            {apart && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <label
                    htmlFor="in-note"
                    style={{ font: '500 13px/1.3 var(--font-body)', color: 'var(--text-2)' }}
                  >
                    Note (required)
                  </label>
                  <input
                    id="in-note"
                    value={note}
                    onChange={(event) => {
                      setNote(event.currentTarget.value);
                    }}
                    maxLength={1000}
                    placeholder="e.g. crack at the left foot, 8 mm"
                    style={{
                      height: 'var(--ctl-h)',
                      boxSizing: 'border-box',
                      padding: '0 12px',
                      border: `1px solid ${error !== null && note.trim() === '' ? 'var(--danger)' : 'var(--line-strong)'}`,
                      background: 'var(--bg)',
                      font: '400 15px/1 var(--font-body)',
                      color: 'var(--text)',
                      outline: 'none',
                    }}
                  />
                </div>
                <Notice
                  tone="info"
                  title="A photo is not kept at intake yet."
                  line="Name what you see in the note; the photograph is taken at QC."
                />
              </>
            )}
            <span style={{ font: '600 16px/1.3 var(--font-body)', marginTop: '4px' }}>
              2 · Put it in a bin
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {usable.length === 0 && (
                <span style={{ font: '400 14px/1.4 var(--font-body)', color: 'var(--text-2)' }}>
                  {apart ? 'No quarantine bin has room.' : 'No intake bin has room.'} Add one in
                  Bins.
                </span>
              )}
              {usable.map((b) => (
                <button
                  key={b.bin}
                  type="button"
                  onClick={() => {
                    setBin(b.bin);
                  }}
                  aria-pressed={binChosen === b.bin}
                  style={{
                    flex: '1 1 120px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: '4px',
                    padding: '10px 12px',
                    border: `2px solid ${binChosen === b.bin || apart ? 'var(--text)' : 'var(--line-strong)'}`,
                    background: 'var(--bg)',
                    color: 'var(--text)',
                  }}
                >
                  <span style={{ font: '600 16px/1 var(--font-code)' }}>{b.code}</span>
                  <span style={{ font: '400 12px/1.3 var(--font-body)', color: 'var(--text-3)' }}>
                    {`${b.zone} · ${String(b.holds)} / ${String(b.capacity)}`}
                  </span>
                </button>
              ))}
            </div>
            {error !== null && <Notice tone="error" title={error.title} code={error.code} />}
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={receive}
                disabled={busy}
                style={{
                  flex: '1',
                  height: 'var(--ctl-xl)',
                  border: '0',
                  background: 'var(--primary)',
                  color: 'var(--on-primary)',
                  font: '600 16px/1 var(--font-body)',
                }}
              >
                Receive piece
              </button>
              <button
                type="button"
                onClick={() => {
                  setPiece(null);
                }}
                style={{
                  height: 'var(--ctl-xl)',
                  padding: '0 16px',
                  border: '1.5px solid var(--line-strong)',
                  background: 'transparent',
                  color: 'var(--text)',
                  font: '500 15px/1 var(--font-body)',
                }}
              >
                Cancel
              </button>
            </div>
          </section>
        </>
      )}
      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <SectionTitle>This session</SectionTitle>
        <DataTable
          label="This session"
          cols={[
            { k: 'p', l: 'Piece' },
            { k: 'c', l: 'Craft' },
            { k: 'o', l: 'Outcome' },
            { k: 'b', l: 'Bin' },
            { k: 't', l: 'At (IST)', al: 'right' },
          ]}
          rows={rows}
          state={rows.length === 0 ? 'empty' : 'ready'}
          emptyTitle="Nothing scanned yet this session."
          minW="560px"
        />
      </section>
    </Main>
  );
}
