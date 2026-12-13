import type { OpsOutput } from '@kalakar/contracts/ops';
import { useRef, useState } from 'react';
import { call, problemOf } from '../api.js';
import { dayTime, feedback, said, scanCode, short, uuidV7 } from '../kh.js';
import { Head, Main, SectionTitle, useLoad } from '../page.js';
import { DataTable, Notice, ScanBar, ScanResult, type Fact, type Row } from '../parts.js';
import { sendPhoto } from '../photo.js';
import { go } from '../router.js';
import { useDesk } from '../shell.js';

// Hub QC.dc.html: inspection against the craft's checklist in force (task 2.19; DM-09 §05, §06).
// The verdict is the findings' own (decision 0075): the one chosen must agree with them.
type Piece = NonNullable<OpsOutput<'scan'>>;
type Checklist = NonNullable<OpsOutput<'checklist'>>;
type Verdict = 'passed' | 'failed_minor' | 'failed_major';
const VERDICT_TONE: Readonly<Record<Verdict, 'ok' | 'wait' | 'bad'>> = {
  passed: 'ok',
  failed_minor: 'wait',
  failed_major: 'bad',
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
interface Note {
  readonly tone: 'error' | 'success' | 'info';
  readonly title: string;
  readonly line?: string;
  readonly code?: string;
  readonly refNo?: string;
}

const titleOf = (piece: Piece) => piece.title ?? piece.craftName ?? short(piece.piece);
const waited = (since: string, now: number) => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${String(minutes)} min` : `${String(hours)} h ${String(minutes % 60)} min`;
};

function Inspect({
  piece,
  checklist,
  onDone,
}: {
  readonly piece: Piece;
  readonly checklist: Checklist;
  readonly onDone: (done: Said) => void;
}) {
  const { hub, refresh } = useDesk();
  const [walked, setWalked] = useState<ReadonlySet<string>>(new Set());
  const [found, setFound] = useState<ReadonlyMap<string, string>>(new Map());
  const [verdict, setVerdict] = useState<Verdict | ''>('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const attempt = useRef(uuidV7());
  const camera = useRef<HTMLInputElement>(null);
  const { items, findings } = checklist.body;
  const earlier = piece.held?.attempts ?? [];
  const chosen = findings.filter(({ code }) => found.has(code));
  const expected: Verdict = chosen.some(({ severity }) => severity === 'major')
    ? 'failed_major'
    : chosen.length > 0
      ? 'failed_minor'
      : 'passed';
  const reason =
    expected === 'passed'
      ? 'QC.PASSED'
      : ((chosen.find(({ severity }) => severity === 'major') ?? chosen[0])?.code ?? '');
  const lastWalked = [...walked].at(-1) ?? items[0]?.item ?? '';

  const toggleItem = (item: string) => {
    setWalked((all) => {
      const next = new Set(all);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      return next;
    });
    setNote(null);
  };
  const toggleFinding = (code: string) => {
    setFound((all) => {
      const next = new Map(all);
      if (next.has(code)) next.delete(code);
      else next.set(code, lastWalked);
      return next;
    });
    setNote(null);
  };

  const shoot = (file: File | undefined) => {
    if (file === undefined) return;
    setSending(true);
    sendPhoto(piece.piece, file)
      .then((asset) => {
        setPhoto(asset);
      })
      .catch((failure: unknown) => {
        const p = problemOf(failure);
        setNote({
          tone: 'error',
          title: failure instanceof Error && !('problem' in failure) ? failure.message : p.title,
          code: p.code,
        });
      })
      .finally(() => {
        setSending(false);
      });
  };

  /** Where the piece is set after its verdict: a ready shelf, a QC shelf for rework, or quarantine. */
  const settle = async (outcome: Verdict, bins: OpsOutput<'bins'>) => {
    const zone = outcome === 'passed' ? 'ready' : outcome === 'failed_minor' ? 'qc' : 'quarantine';
    const target = bins.find((b) => b.active && b.zone === zone && b.holds < b.capacity);
    if (target === undefined) return null;
    if (piece.held?.bin.bin !== target.bin) {
      await call('moveToBin', { piece: piece.piece, bin: target.bin });
    }
    return target.code;
  };

  const record = () => {
    if (walked.size < items.length) {
      feedback('bad');
      setNote({
        tone: 'error',
        title: `Check every item on the checklist first (${String(walked.size)} of ${String(items.length)}).`,
        code: 'HUB.CHECKLIST_NOT_WALKED',
      });
      return;
    }
    if (verdict === '') {
      feedback('bad');
      setNote({ tone: 'error', title: 'Choose a verdict.', code: 'QC.VERDICT_REQUIRED' });
      return;
    }
    if (verdict !== expected) {
      feedback('bad');
      setNote({
        tone: 'error',
        title: 'The verdict doesn’t agree with the findings.',
        line: 'A major finding needs “Failed (major)”. Minor findings only need “Failed (minor)”. No findings means “Passed”.',
        code: 'QC.VERDICT_MISMATCH',
      });
      return;
    }
    if (photo === null) {
      feedback('bad');
      setNote({
        tone: 'error',
        title: 'Take a photo of the piece before recording the result.',
        code: 'HUB.MAJOR_NEEDS_PHOTO',
      });
      return;
    }
    void (async () => {
      try {
        const done = await call('inspect', {
          attempt: attempt.current,
          piece: piece.piece,
          itemsChecked: items.map(({ item }) => item),
          findings: chosen.map(({ code }) => ({
            item: found.get(code) ?? lastWalked,
            code,
            note: null,
          })),
          photo,
        });
        const outcome = done.held?.attempts.at(-1)?.verdict ?? expected;
        const bin = await settle(outcome, await call('bins', { hub: hub.hub }));
        refresh();
        feedback(VERDICT_TONE[outcome]);
        const facts: Fact[] = [{ k: 'Piece', v: short(piece.piece) }];
        if (outcome === 'passed') {
          onDone({
            tone: 'ok',
            kicker: 'Passed',
            title: `${titleOf(piece)} → ${bin === null ? 'a ready bin' : `ready bin ${bin}`}`,
            line:
              bin === null
                ? 'No ready bin has room: add one in Bins. It can be packed when it’s ordered.'
                : 'It can be packed when it’s ordered.',
            facts: [
              ...facts,
              { k: 'Attempt', v: String(earlier.length + 1) },
              { k: 'Checklist', v: `v${String(checklist.versionNo)}` },
            ],
            code: 'QC.PASSED',
          });
        } else if (outcome === 'failed_minor') {
          onDone({
            tone: 'wait',
            kicker: 'Failed (minor)',
            title: `${titleOf(piece)} → back for rework`,
            line: `${bin === null ? 'Set it aside.' : `Set it in ${bin}.`} The maker is told what to fix; it comes back for attempt ${String(earlier.length + 2)}.`,
            facts: [...facts, { k: 'Findings', v: chosen.map(({ code }) => code).join(', ') }],
            code: reason,
          });
        } else {
          const raised = (await call('exceptions', { hub: hub.hub })).find(
            ({ kind, subject }) => kind === 'qc_major_failure' && subject === piece.piece,
          );
          onDone({
            tone: 'bad',
            kicker: 'Failed (major)',
            title: `${titleOf(piece)} → ${bin === null ? 'quarantine' : `quarantine ${bin}`}`,
            line: 'An exception was raised and assigned. Quarantine never feeds packing.',
            facts: [
              ...facts,
              ...(raised === undefined
                ? []
                : [
                    { k: 'Exception', v: short(raised.exception) },
                    { k: 'Owner', v: short(raised.owner) },
                    { k: 'Due', v: dayTime(raised.dueAt) },
                  ]),
            ],
            code: 'HUB.QC_MAJOR_FAILURE',
          });
        }
      } catch (failure) {
        feedback('bad');
        const p = problemOf(failure);
        setNote({ tone: 'error', title: p.title, code: p.code, refNo: short(p.ref) });
      }
    })();
  };

  return (
    <>
      <section
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '14px',
          alignItems: 'flex-start',
          padding: 'var(--card-pad)',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
        }}
      >
        <div
          style={{
            flex: '1 1 220px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <span
            style={{
              font: '500 11px/1.2 var(--font-code)',
              letterSpacing: '.1em',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            {`${piece.craftName ?? short(piece.craft)} · attempt ${String(earlier.length + 1)}`}
          </span>
          <span style={{ font: '600 20px/1.25 var(--font-body)' }}>{titleOf(piece)}</span>
          <span
            style={{
              font: '400 13px/1.4 var(--font-code)',
              color: 'var(--text-2)',
              wordBreak: 'break-all',
            }}
          >
            {piece.piece}
          </span>
        </div>
      </section>
      {earlier.map((a) => (
        <div
          key={a.attempt}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px 16px',
            padding: '10px 14px',
            border: '1px solid var(--line)',
            background: 'var(--bg)',
          }}
        >
          <span
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              font: '400 13.5px/1.4 var(--font-body)',
            }}
          >
            {`Attempt ${String(a.attemptNo)} · ${dayTime(a.inspectedAt)}`}{' '}
            <span
              style={{
                padding: '3px 7px',
                background: `var(--st-${VERDICT_TONE[a.verdict]}-bg)`,
                color: `var(--st-${VERDICT_TONE[a.verdict]}-fg)`,
                font: '500 12px/1.2 var(--font-body)',
              }}
            >
              {said(a.verdict)}
            </span>
            <span style={{ font: '400 12px/1.3 var(--font-code)', color: 'var(--text-2)' }}>
              {a.findings.map(({ code }) => code).join(' · ') || a.reasonCode}
            </span>
          </span>
        </div>
      ))}
      {note !== null && (
        <Notice
          tone={note.tone}
          title={note.title}
          {...(note.line === undefined ? {} : { line: note.line })}
          {...(note.code === undefined ? {} : { code: note.code })}
          {...(note.refNo === undefined ? {} : { refNo: note.refNo })}
        />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section
          style={{
            flex: '1.2 1 360px',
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
            <SectionTitle>{`Checklist v${String(checklist.versionNo)} · ${piece.craftName ?? short(piece.craft)}`}</SectionTitle>
            <span
              style={{
                font: '500 14px/1 var(--font-code)',
                color: walked.size === items.length ? 'var(--st-ok-fg)' : 'var(--text-2)',
              }}
            >
              {`${String(walked.size)} / ${String(items.length)}`}
            </span>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid var(--line)',
              background: 'var(--surface)',
            }}
          >
            {items.map(({ item, label }) => {
              const on = walked.has(item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    toggleItem(item);
                  }}
                  role="checkbox"
                  aria-checked={on}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    minHeight: '52px',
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
                  <span style={{ font: '400 15px/1.35 var(--font-body)' }}>{label}</span>
                </button>
              );
            })}
          </div>
        </section>
        <section
          style={{
            flex: '1 1 320px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <SectionTitle>Findings</SectionTitle>
            <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
              Codes from this checklist only. Tap to add or remove.
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {findings.map(({ code, severity }) => {
                const on = found.has(code);
                const k = severity === 'major' ? 'bad' : 'wait';
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      toggleFinding(code);
                    }}
                    aria-pressed={on}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      minHeight: '44px',
                      padding: '0 12px',
                      border: `1.5px solid ${on ? `var(--st-${k}-fg)` : 'var(--line-strong)'}`,
                      background: on ? `var(--st-${k}-bg)` : 'var(--surface)',
                      color: 'var(--text)',
                    }}
                  >
                    <span style={{ font: '500 12.5px/1 var(--font-code)' }}>{code}</span>
                    <span
                      style={{
                        padding: '2px 6px',
                        background: `var(--st-${k}-bg)`,
                        color: `var(--st-${k}-fg)`,
                        font: '500 11px/1.2 var(--font-body)',
                      }}
                    >
                      {severity}
                    </span>
                  </button>
                );
              })}
            </div>
            {/* DM-09 keeps each finding against the item it was found on (§05). */}
            {chosen.map(({ code }) => (
              <label
                key={code}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  font: '400 13px/1.3 var(--font-body)',
                  color: 'var(--text-2)',
                }}
              >
                <span style={{ font: '500 12px/1 var(--font-code)' }}>{code}</span> found on
                <select
                  value={found.get(code) ?? ''}
                  onChange={(event) => {
                    const item = event.currentTarget.value;
                    setFound((all) => new Map(all).set(code, item));
                  }}
                  aria-label={`Item ${code} was found on`}
                  style={{
                    flex: '1',
                    minWidth: '0',
                    height: '36px',
                    padding: '0 8px',
                    border: '1px solid var(--line-strong)',
                    background: 'var(--surface)',
                    font: '400 13px/1 var(--font-body)',
                    color: 'var(--text)',
                  }}
                >
                  {items.map(({ item, label }) => (
                    <option key={item} value={item}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <SectionTitle>Verdict</SectionTitle>
            <div
              role="radiogroup"
              aria-label="Verdict"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3,minmax(0,1fr))',
                gap: '6px',
              }}
            >
              {(['passed', 'failed_minor', 'failed_major'] as const).map((v) => {
                const on = verdict === v;
                const k = VERDICT_TONE[v];
                const words = said(v);
                return (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setVerdict(v);
                      setNote(null);
                    }}
                    style={{
                      minHeight: 'var(--ctl-xl)',
                      padding: '4px 6px',
                      border: `2px solid ${on ? `var(--st-${k}-fg)` : 'var(--line-strong)'}`,
                      background: on ? `var(--st-${k}-bg)` : 'var(--surface)',
                      color: on ? `var(--st-${k}-fg)` : 'var(--text)',
                      font: '600 14px/1.15 var(--font-body)',
                    }}
                  >
                    {words.charAt(0).toUpperCase() + words.slice(1)}
                  </button>
                );
              })}
            </div>
            <select
              value={reason}
              disabled
              aria-label="Reason code"
              style={{
                height: 'var(--ctl-h)',
                padding: '0 10px',
                border: '1px solid var(--line-strong)',
                background: 'var(--surface)',
                font: '500 13.5px/1 var(--font-code)',
                color: 'var(--text)',
              }}
            >
              <option value={reason}>{reason}</option>
            </select>
          </div>
          <input
            ref={camera}
            type="file"
            accept="image/jpeg,image/png,image/heic,image/webp"
            capture="environment"
            className="kh-sr"
            aria-label="Photo of the piece"
            onChange={(event) => {
              shoot(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => camera.current?.click()}
            disabled={sending}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              height: 'var(--ctl-xl)',
              padding: '0 14px',
              border: `2px dashed ${photo === null ? 'var(--line-strong)' : 'var(--st-ok-fg)'}`,
              background: photo === null ? 'var(--surface)' : 'var(--st-ok-bg)',
              color: 'var(--text)',
              font: '500 15px/1 var(--font-body)',
            }}
          >
            {sending
              ? 'Sending the photo…'
              : photo === null
                ? 'Take a photo of the piece'
                : '✓ Photo taken · retake'}
            <span style={{ font: '500 12px/1 var(--font-code)', color: 'var(--text-3)' }}>
              required
            </span>
          </button>
          <button
            type="button"
            onClick={record}
            style={{
              height: 'var(--ctl-xl)',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '600 16px/1 var(--font-body)',
            }}
          >
            Record QC result
          </button>
          <span style={{ font: '400 12.5px/1.45 var(--font-body)', color: 'var(--text-3)' }}>
            A recorded result is never edited. A mistake is corrected by a new attempt.
          </span>
        </section>
      </div>
    </>
  );
}

export function Qc() {
  const { hub } = useDesk();
  const [mode, setMode] = useState<'queue' | 'inspect' | 'done'>('queue');
  const [piece, setPiece] = useState<Piece | null>(null);
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [result, setResult] = useState<Said | null>(null);
  const [done, setDone] = useState<Said | null>(null);
  const floor = useLoad(
    () => call('floor', { hub: hub.hub }),
    [hub.hub, mode],
    (all) => !all.some(({ held }) => held?.next === 'inspect' || held?.next === 'rework'),
  );
  const back = () => {
    setMode('queue');
    setPiece(null);
    setResult(null);
    setDone(null);
  };
  const open = (found: Piece) => {
    void call('checklist', { craft: found.craft })
      .then((list) => {
        if (list === null) {
          feedback('bad');
          setResult({
            tone: 'bad',
            kicker: 'No checklist',
            title: `${titleOf(found)} can’t be inspected yet.`,
            line: 'This craft has no checklist yet: two founders write one, in the admin console.',
            code: 'HUB.NO_CHECKLIST',
          });
          return;
        }
        feedback('ok');
        setChecklist(list);
        setPiece(found);
        setResult(null);
        setMode('inspect');
      })
      .catch((failure: unknown) => {
        const p = problemOf(failure);
        setResult({
          tone: 'bad',
          kicker: 'Not opened',
          title: p.title,
          code: p.code,
          refNo: short(p.ref),
        });
      });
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
      const held = found.held;
      if (held === null) {
        feedback('bad');
        setResult({
          tone: 'bad',
          kicker: 'Not received',
          title: `${titleOf(found)} hasn’t been received at the hub.`,
          line: 'Receive it at Intake first.',
          code: 'HUB.NOT_RECEIVED',
          primary: 'Go to Intake',
          go: () => {
            go('/intake');
          },
        });
        return;
      }
      if (held.bin.zone === 'quarantine' && held.next !== 'inspect') {
        feedback('bad');
        setResult({
          tone: 'bad',
          kicker: 'In quarantine',
          title: `${titleOf(found)} is in quarantine.`,
          line: 'It failed QC with a major finding. It can only leave quarantine when its exception is resolved.',
          facts: [
            { k: 'Piece', v: short(found.piece) },
            { k: 'Bin', v: held.bin.code },
          ],
          code: 'HUB.IN_QUARANTINE',
          primary: 'Open the exceptions',
          go: () => {
            go('/exceptions');
          },
        });
        return;
      }
      if (held.next !== 'inspect' && held.next !== 'rework') {
        feedback('wait');
        setResult({
          tone: 'wait',
          kicker: 'Already settled',
          title: `${titleOf(found)} has passed QC.`,
          line: 'A piece that passed is not inspected again.',
          code: 'HUB.QC_SETTLED',
          primary: 'Open the piece',
          go: () => {
            go(`/pieces/${found.piece}`);
          },
        });
        return;
      }
      open(found);
    });
  };
  const now = Date.now();
  const queue = (floor.data ?? []).filter(
    ({ held }) => held?.next === 'inspect' || held?.next === 'rework',
  );
  const rows: Row[] = queue.map((p) => {
    const tries = p.held?.attempts ?? [];
    const since = tries.at(-1)?.inspectedAt ?? p.held?.receivedAt ?? '';
    return {
      key: p.piece,
      hi: tries.length > 0,
      cells: {
        p: { t: 'id', v: p.piece, sub: titleOf(p) },
        c: p.craftName ?? short(p.craft),
        a: { t: 'mono', v: String(tries.length + 1) },
        b: { t: 'mono', v: p.held?.bin.code ?? '—' },
        w: { t: 'mono', v: since === '' ? '—' : waited(since, now) },
        x: {
          t: 'acts',
          acts: [
            {
              label: 'Inspect',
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
    <Main label="Hub · QC" gap="16px">
      <Head
        kicker="Floor · inspection"
        title="QC"
        aside={
          mode === 'inspect' ? (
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
          ) : undefined
        }
      />
      {mode === 'queue' && (
        <>
          <ScanBar label="Scan the piece to inspect" onScan={scan} />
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
            <SectionTitle>Waiting for QC</SectionTitle>
            <DataTable
              label="Waiting for QC"
              cols={[
                { k: 'p', l: 'Piece' },
                { k: 'c', l: 'Craft' },
                { k: 'a', l: 'Attempt', al: 'right' },
                { k: 'b', l: 'Bin' },
                { k: 'w', l: 'Waiting', al: 'right' },
                { k: 'x', l: '', al: 'right' },
              ]}
              rows={rows}
              state={floor.state}
              errCode={floor.code}
              errRef={floor.refNo}
              onRetry={floor.reload}
              emptyTitle="Nothing is waiting for QC."
              minW="620px"
            />
          </section>
        </>
      )}
      {mode === 'inspect' && piece !== null && checklist !== null && (
        <Inspect
          piece={piece}
          checklist={checklist}
          onDone={(said) => {
            setDone(said);
            setMode('done');
          }}
        />
      )}
      {mode === 'done' && done !== null && (
        <ScanResult
          tone={done.tone}
          kicker={done.kicker}
          title={done.title}
          {...(done.line === undefined ? {} : { line: done.line })}
          {...(done.facts === undefined ? {} : { facts: done.facts })}
          {...(done.code === undefined ? {} : { code: done.code })}
          primary="Inspect the next piece"
          onPrimary={back}
        />
      )}
    </Main>
  );
}
