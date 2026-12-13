import type { OpsOutput } from '@kalakar/contracts/ops';
import { useRef, useState } from 'react';
import { call, problemOf, storyCard } from '../api.js';
import { feedback, said, scanCode, short, uuidV7 } from '../kh.js';
import { Head, Main, SectionTitle, useLoad } from '../page.js';
import { DataTable, Notice, ScanBar, ScanResult, type Fact, type Row } from '../parts.js';
import { go } from '../router.js';
import { useDesk } from '../shell.js';

// Hub Packing.dc.html: a passed piece packed to the specification in force, with its story card
// (tasks 2.12, 2.13, 2.20; DM-09 §07). Quarantine never feeds packing.
type Piece = NonNullable<OpsOutput<'scan'>>;
type Spec = NonNullable<OpsOutput<'packingSpec'>>;
type Fragility = 'robust' | 'moderate' | 'fragile' | 'very_fragile';
const FRAGILITIES: readonly Fragility[] = ['robust', 'moderate', 'fragile', 'very_fragile'];
const MISSING: Readonly<Record<string, string>> = {
  title: 'the piece’s title',
  maker: 'the maker (not shown, or not agreed)',
  craft: 'the craft',
  care: 'how to care for it',
  certificate_address: 'the QR code (the shop has no address yet)',
};
interface Said {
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
const titleOf = (piece: Piece) => piece.title ?? piece.craftName ?? short(piece.piece);
const waited = (since: string, now: number) => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours === 0
    ? `${String(minutes)} min`
    : `${String(hours)} h ${String(minutes % 60).padStart(2, '0')} min`;
};

/** What the specification asks for a fragility class (DM-09 §07: layers, corner blocks, void fill). */
function needs(layers: Spec['body'][Fragility]): readonly (readonly [string, string])[] {
  return [
    [`Wrap in ${String(layers.layers)} ${layers.layers === 1 ? 'layer' : 'layers'}`, 'layers'],
    ...(layers.cornerBlocks ? [['Corner blocks on every corner', 'corner blocks'] as const] : []),
    ...(layers.voidFill ? [['Fill every gap in the box', 'void fill'] as const] : []),
  ];
}

function Pack({
  piece,
  spec,
  onDone,
}: {
  readonly piece: Piece;
  readonly spec: Spec;
  readonly onDone: (done: Said) => void;
}) {
  const { hub, refresh } = useDesk();
  const [fragility, setFragility] = useState<Fragility>('moderate');
  const [took, setTook] = useState<ReadonlySet<number>>(new Set());
  const [printed, setPrinted] = useState({ card: false, care: false });
  const [missing, setMissing] = useState<readonly string[]>([]);
  const [size, setSize] = useState({ L: '', W: '', H: '', G: '' });
  const [error, setError] = useState<readonly [string, string] | null>(null);
  const packing = useRef(uuidV7());
  const list = needs(spec.body[fragility]);
  const whole = (v: string) => /^\d+$/.test(v) && Number(v) > 0;

  const print = (what: 'card' | 'care') => {
    // A tab is opened now, while the tap still counts, and the card is put in it when it arrives.
    const tab = window.open('', '_blank');
    storyCard(piece.piece)
      .then(({ pdf, missing: left }) => {
        const address = URL.createObjectURL(pdf);
        if (tab === null) window.location.assign(address);
        else tab.location.href = address;
        setMissing(left);
        // The care instructions are printed on the card's back (decision 0076): one print gives both.
        setPrinted({ card: true, care: true });
      })
      .catch((failure: unknown) => {
        tab?.close();
        const p = problemOf(failure);
        setError([p.title, p.code]);
      });
    if (what === 'care') setError(null);
  };

  const done = () => {
    if (took.size < list.length) {
      feedback('bad');
      setError(['Do every step the spec needs first.', 'HUB.SPEC_INCOMPLETE']);
      return;
    }
    if (!printed.card || !printed.care) {
      feedback('bad');
      setError([
        'Print the story card and the care instructions; both go in every parcel.',
        'HUB.INSERTS_MISSING',
      ]);
      return;
    }
    if (!(['L', 'W', 'H', 'G'] as const).every((k) => whole(size[k]))) {
      feedback('bad');
      setError(['Measure the box in whole millimetres and grams.', 'HUB.BAD_ENTRY']);
      return;
    }
    void (async () => {
      try {
        await call('pack', {
          packing: packing.current,
          piece: piece.piece,
          fragility,
          grossWeightG: Number(size.G),
          dimensionsMm: { length: Number(size.L), width: Number(size.W), height: Number(size.H) },
        });
        const cage = (await call('bins', { hub: hub.hub })).find(
          (b) => b.active && b.zone === 'dispatch' && b.holds < b.capacity,
        );
        if (cage !== undefined) await call('moveToBin', { piece: piece.piece, bin: cage.bin });
        refresh();
        feedback('ok');
        onDone({
          tone: 'ok',
          kicker: 'Packed',
          title: `${titleOf(piece)} → ${cage === undefined ? 'dispatch' : `dispatch cage ${cage.code}`}`,
          line:
            cage === undefined
              ? 'No dispatch cage has room: add one in Bins. It’s in the dispatch queue.'
              : 'It’s in the dispatch queue.',
          facts: [
            { k: 'Box', v: `${size.L} × ${size.W} × ${size.H} mm` },
            { k: 'Gross', v: `${size.G} g` },
          ],
        });
      } catch (failure) {
        feedback('bad');
        const p = problemOf(failure);
        setError([p.title, [p.code, short(p.ref)].filter(Boolean).join(' · ')]);
      }
    })();
  };

  return (
    <>
      <ScanResult
        tone="ok"
        kicker={`Ready to pack · ${said(fragility)}`}
        title={titleOf(piece)}
        facts={[
          { k: 'Piece', v: short(piece.piece) },
          { k: 'Craft', v: piece.craftName ?? short(piece.craft) },
          { k: 'From bin', v: piece.held?.bin.code ?? '—' },
        ]}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section
          style={{
            flex: '1 1 340px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <SectionTitle>1 · What the spec needs</SectionTitle>
          <div
            role="radiogroup"
            aria-label="Fragility"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))',
              border: '1px solid var(--line-strong)',
            }}
          >
            {FRAGILITIES.map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={fragility === f}
                onClick={() => {
                  setFragility(f);
                  setTook(new Set());
                }}
                style={{
                  minHeight: 'var(--ctl-h)',
                  padding: '6px 10px',
                  border: '0',
                  background: fragility === f ? 'var(--primary)' : 'var(--surface)',
                  color: fragility === f ? 'var(--on-primary)' : 'var(--text)',
                  font: '500 14px/1.2 var(--font-body)',
                }}
              >
                {said(f)}
              </button>
            ))}
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid var(--line)',
              background: 'var(--surface)',
            }}
          >
            {list.map(([l, what], i) => {
              const on = took.has(i);
              return (
                <button
                  key={l}
                  type="button"
                  onClick={() => {
                    setTook((all) => {
                      const next = new Set(all);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    });
                    setError(null);
                  }}
                  role="checkbox"
                  aria-checked={on}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    minHeight: '60px',
                    padding: '8px 14px',
                    border: '0',
                    borderBottom: '1px solid var(--line)',
                    background: on ? 'var(--st-ok-bg)' : 'transparent',
                    textAlign: 'left',
                    color: 'var(--text)',
                  }}
                >
                  <span
                    style={{
                      flex: 'none',
                      width: '24px',
                      height: '24px',
                      boxSizing: 'border-box',
                      border: `2px solid ${on ? 'var(--st-ok-fg)' : 'var(--line-strong)'}`,
                      background: on ? 'var(--st-ok-fg)' : 'transparent',
                      color: 'var(--surface)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      font: '700 14px/1 var(--font-body)',
                    }}
                  >
                    {on ? '✓' : ''}
                  </span>
                  <span
                    style={{
                      flex: '1',
                      minWidth: '0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                    }}
                  >
                    <span style={{ font: '500 15px/1.3 var(--font-body)' }}>{l}</span>
                    <span
                      style={{ font: '400 12px/1.35 var(--font-code)', color: 'var(--text-3)' }}
                    >
                      {`${spec.version} · ${what}`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <span style={{ font: '400 12.5px/1.45 var(--font-body)', color: 'var(--text-3)' }}>
            Supplies are not counted by lot yet.
          </span>
        </section>
        <section
          style={{
            flex: '1 1 320px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <SectionTitle>2 · Print for the parcel</SectionTitle>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            {(
              [
                ['card', 'Story card (PDF)'],
                ['care', 'Care instructions'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  print(k);
                }}
                style={{
                  minHeight: 'var(--ctl-xl)',
                  padding: '6px 10px',
                  border: `2px solid ${printed[k] ? 'var(--st-ok-fg)' : 'var(--line-strong)'}`,
                  background: printed[k] ? 'var(--st-ok-bg)' : 'var(--surface)',
                  color: 'var(--text)',
                  font: '600 14.5px/1.2 var(--font-body)',
                }}
              >
                {printed[k] ? `✓ ${l} printed` : `Print ${l.toLowerCase()}`}
              </button>
            ))}
          </div>
          {missing.length > 0 && (
            <Notice
              tone="waiting"
              title="The card leaves out what isn’t shown in the shop yet."
              line={`Not on this card: ${missing.map((m) => MISSING[m] ?? m).join(', ')}.`}
            />
          )}
          <h2 style={{ margin: '4px 0 0', font: '600 16px/1.3 var(--font-body)' }}>
            3 · Measure the box
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2,minmax(0,1fr))',
              gap: '8px',
            }}
          >
            {(
              [
                ['L', 'Length (mm)'],
                ['W', 'Width (mm)'],
                ['H', 'Height (mm)'],
                ['G', 'Gross weight (g)'],
              ] as const
            ).map(([k, l]) => (
              <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                <span style={{ font: '500 12.5px/1.3 var(--font-body)', color: 'var(--text-2)' }}>
                  {l}
                </span>
                <input
                  inputMode="numeric"
                  value={size[k]}
                  onChange={(event) => {
                    const typed = event.currentTarget.value.replace(/\D/g, '');
                    setSize((all) => ({ ...all, [k]: typed }));
                    setError(null);
                  }}
                  className="kh-code"
                  style={{
                    height: 'var(--ctl-xl)',
                    boxSizing: 'border-box',
                    padding: '0 12px',
                    border: `1.5px solid ${error !== null && !whole(size[k]) ? 'var(--danger)' : 'var(--line-strong)'}`,
                    background: 'var(--surface)',
                    font: '500 20px/1 var(--font-code)',
                    color: 'var(--text)',
                    outline: 'none',
                  }}
                />
              </label>
            ))}
          </div>
          {error !== null && <Notice tone="error" title={error[0]} code={error[1]} />}
          <button
            type="button"
            onClick={done}
            style={{
              height: 'var(--ctl-xl)',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '600 16px/1 var(--font-body)',
            }}
          >
            Packed · send to dispatch
          </button>
        </section>
      </div>
    </>
  );
}

export function Packing() {
  const { hub } = useDesk();
  const [piece, setPiece] = useState<Piece | null>(null);
  const [result, setResult] = useState<Said | null>(null);
  const spec = useLoad(
    () => call('packingSpec', null),
    [],
    (found) => found === null,
  );
  const floor = useLoad(
    () => call('floor', { hub: hub.hub }),
    [hub.hub, piece],
    (all) => !all.some(({ held }) => held?.next === 'pack'),
  );
  const back = () => {
    setPiece(null);
  };
  const open = (found: Piece) => {
    const held = found.held;
    if (held?.bin.zone === 'quarantine') {
      feedback('bad');
      setResult({
        tone: 'bad',
        kicker: 'Refused · quarantine',
        title: `${titleOf(found)} is in quarantine and can’t be packed.`,
        line: 'Quarantine never feeds packing. Its exception must be resolved first.',
        facts: [
          { k: 'Piece', v: short(found.piece) },
          { k: 'Bin', v: held.bin.code },
        ],
        code: 'HUB.IN_QUARANTINE',
      });
      return;
    }
    if (held?.next !== 'pack') {
      feedback('bad');
      const last = held?.attempts.at(-1)?.verdict;
      setResult(
        (held?.packed ?? null) === null
          ? {
              tone: 'bad',
              kicker: 'Refused · not passed QC',
              title: `${titleOf(found)} hasn’t passed QC.`,
              line: 'Only pieces that passed QC can be packed. Send it to QC first.',
              facts: [
                { k: 'Piece', v: short(found.piece) },
                { k: 'Last QC', v: last === undefined ? 'none yet' : said(last) },
              ],
              code: 'HUB.NOT_PASSED',
              primary: 'Open in QC',
              go: () => {
                go('/qc');
              },
            }
          : {
              tone: 'wait',
              kicker: 'Already packed',
              title: `${titleOf(found)} is packed.`,
              code: 'HUB.PACKED_ALREADY',
              primary: 'Go to Dispatch',
              go: () => {
                go('/dispatch');
              },
            },
      );
      return;
    }
    if (spec.data === null) {
      feedback('bad');
      setResult({
        tone: 'bad',
        kicker: 'No packing specification',
        title: 'Nothing can be packed yet.',
        line: 'There is no packing specification yet: two founders write one, in the admin console.',
        code: 'HUB.NO_PACKING_SPEC',
      });
      return;
    }
    feedback('ok');
    setResult(null);
    setPiece(found);
  };
  const scan = (typed: string) => {
    void call('scan', { code: scanCode(typed) }).then((found) => {
      if (found === null) {
        feedback('bad');
        setResult({
          tone: 'bad',
          kicker: 'Not found',
          title: 'No piece has this tag.',
          code: 'PIECE.TAG_NOT_FOUND',
        });
        return;
      }
      open(found);
    });
  };
  const now = Date.now();
  const rows: Row[] = (floor.data ?? [])
    .filter(({ held }) => held?.next === 'pack')
    .map((p) => {
      const since = p.held?.attempts.at(-1)?.inspectedAt ?? p.held?.receivedAt ?? '';
      return {
        key: p.piece,
        cells: {
          p: { t: 'id', v: p.piece, sub: titleOf(p) },
          o: { t: 'mono', v: '—' },
          f: { t: 'mono', v: 'chosen at packing' },
          b: { t: 'mono', v: p.held?.bin.code ?? '—' },
          w: { t: 'mono', v: since === '' ? '—' : waited(since, now) },
          x: {
            t: 'acts',
            acts: [
              {
                label: 'Pack',
                kind: 'primary',
                on: () => {
                  open(p);
                },
              },
            ],
          },
        },
      };
    });
  return (
    <Main label="Hub · Packing" gap="16px">
      <Head
        kicker={
          spec.data === null
            ? 'Floor · no packing spec yet'
            : `Floor · packing spec v${String(spec.data.versionNo)}`
        }
        title="Packing"
        aside={
          piece === null ? undefined : (
            <button
              type="button"
              onClick={back}
              style={{
                height: 'var(--ctl-h)',
                padding: '0 14px',
                border: '1px solid var(--line-strong)',
                background: 'transparent',
                font: '500 14px/1 var(--font-body)',
                color: 'var(--text)',
              }}
            >
              ← Queue
            </button>
          )
        }
      />
      {piece === null || spec.data === null ? (
        <>
          <ScanBar label="Scan the piece to pack" onScan={scan} />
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
          <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <SectionTitle>Ready to pack</SectionTitle>
            <DataTable
              label="Ready to pack"
              cols={[
                { k: 'p', l: 'Piece' },
                { k: 'o', l: 'Order' },
                { k: 'f', l: 'Fragility' },
                { k: 'b', l: 'Bin' },
                { k: 'w', l: 'Waiting', al: 'right' },
                { k: 'x', l: '', al: 'right' },
              ]}
              rows={rows}
              state={floor.state}
              errCode={floor.code}
              errRef={floor.refNo}
              onRetry={floor.reload}
              emptyTitle="Nothing is waiting to be packed."
              minW="700px"
            />
          </section>
        </>
      ) : (
        <Pack
          key={piece.piece}
          piece={piece}
          spec={spec.data}
          onDone={(said) => {
            setPiece(null);
            setResult(said);
          }}
        />
      )}
    </Main>
  );
}
