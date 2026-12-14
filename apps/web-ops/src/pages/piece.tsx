import { call } from '../api.js';
import { dayTime, feedback, said, scanCode, short, tagCode, toneOf } from '../kh.js';
import { Main, SectionTitle, useLoad } from '../page.js';
import { Notice, ScanBar, ScanResult } from '../parts.js';
import { A, go } from '../router.js';
import { useDesk } from '../shell.js';
import { useOpenPiece } from './today.js';

// Hub Piece.dc.html: one piece, opened by scanning it anywhere (task 2.19). Its state and its place
// are two facts (DM-06), and its record here is never edited.
const ARRIVED: Readonly<Record<string, string>> = {
  cluster_batch: 'Arrived on batch',
  direct_drop: 'Dropped directly',
  courier_return: 'Courier return',
  corporate_component: 'Corporate component',
};

export function PieceAtHub({ piece: ref }: { readonly piece: string }) {
  useDesk();
  const { missed } = useOpenPiece();
  const loaded = useLoad(
    () => call('piece', { piece: ref }),
    [ref],
    () => false,
  );
  const piece = loaded.data;
  const scan = (typed: string) => {
    void call('scan', { code: scanCode(typed) }).then((found) => {
      if (found === null) {
        feedback('bad');
        go(`/pieces/${ref}?missed=1`, true);
        return;
      }
      feedback('ok');
      go(`/pieces/${found.piece}`);
    });
  };
  const notFound = missed || new URLSearchParams(window.location.search).get('missed') === '1';
  if (piece === null) {
    return (
      <Main label="Hub · Piece" gap="16px">
        <ScanBar label="Scan another tag" onScan={scan} autofocus={false} />
        {loaded.state === 'error' && (
          <Notice
            tone="error"
            title={
              loaded.code === 'HUB.UNKNOWN_PIECE'
                ? 'No piece has this ID.'
                : 'This piece didn’t load.'
            }
            code={[loaded.code, loaded.refNo].filter(Boolean).join(' · ')}
            action="Try again"
            onAction={loaded.reload}
          />
        )}
      </Main>
    );
  }
  const held = piece.held;
  const quarantined = held?.bin.zone === 'quarantine';
  const title = piece.title ?? piece.craftName ?? short(piece.piece);
  const events: { t: string; at: string; d: string; dot: string }[] = [];
  if (held !== null) {
    events.push({
      t: ARRIVED[held.arrivalKind] ?? 'Received',
      at: dayTime(held.receivedAt),
      d: [
        held.batch === null ? '' : short(held.batch),
        `condition ${said(held.condition)}`,
        held.conditionNote ?? '',
        `by ${short(held.receivedBy)}`,
      ]
        .filter(Boolean)
        .join(' · '),
      dot: held.condition === 'sound' ? 'var(--trust)' : 'var(--danger)',
    });
    for (const a of held.attempts) {
      events.push({
        t: `QC attempt ${String(a.attemptNo)} · ${said(a.verdict)}`,
        at: dayTime(a.inspectedAt),
        d: [
          a.findings.length === 0
            ? 'no findings'
            : a.findings.map(({ code, severity }) => `${code} (${severity})`).join(', '),
          a.checklistVersion,
          a.reasonCode,
        ].join(' · '),
        dot:
          a.verdict === 'failed_major'
            ? 'var(--danger)'
            : a.verdict === 'passed'
              ? 'var(--trust)'
              : 'var(--hallmark)',
      });
    }
    if (held.packed !== null) {
      const { length, width, height } = held.packed.dimensionsMm;
      events.push({
        t: 'Packed',
        at: dayTime(held.packed.packedAt),
        d: `Box ${String(length)} × ${String(width)} × ${String(height)} mm · ${held.packed.grossWeightG.toLocaleString('en-IN')} g · ${held.packed.specVersion}`,
        dot: 'var(--trust)',
      });
    }
    if (held.dispatched !== null) {
      events.push({
        t: 'Handed over',
        at: dayTime(held.dispatched.dispatchedAt),
        d: [held.dispatched.courier, held.dispatched.awb, `to ${held.dispatched.handedOverTo}`]
          .filter(Boolean)
          .join(' · '),
        dot: 'var(--trust)',
      });
    }
  }
  const stTone = toneOf(said(piece.state));
  const facts = [
    ['Artisan', short(piece.artisan)],
    ['Cluster', piece.clusterName ?? '—'],
    ['Fragility', held?.packed === null || held === null ? '—' : said(held.packed.fragility)],
    ['Order', '—'],
    ['Tag code', piece.reference === null ? '—' : tagCode(piece.reference)],
  ];
  return (
    <Main label="Hub · Piece" gap="16px">
      <ScanBar label="Scan another tag" onScan={scan} autofocus={false} />
      {notFound && (
        <ScanResult
          tone="bad"
          kicker="Not found"
          title="No piece has this tag."
          code="PIECE.TAG_NOT_FOUND"
        />
      )}
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'flex-start' }}>
        <div
          style={{
            flex: '1 1 240px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <span
            style={{
              font: '500 10.5px/1.3 var(--font-code)',
              letterSpacing: '.12em',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            Piece · {piece.craftName ?? short(piece.craft)}
          </span>
          <h1
            style={{
              margin: '0',
              font: '500 clamp(24px,2.8vw,30px)/1.1 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
            }}
          >
            {title}
          </h1>
          <span
            style={{
              font: '400 13px/1.35 var(--font-code)',
              color: 'var(--text-2)',
              wordBreak: 'break-all',
            }}
          >
            {piece.piece}
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 9px',
                background: `var(--st-${stTone}-bg)`,
                color: `var(--st-${stTone}-fg)`,
                font: '500 13px/1.2 var(--font-body)',
              }}
            >
              <span style={{ font: '500 10.5px/1 var(--font-code)', opacity: '.8' }}>STATE</span>
              {said(piece.state)}
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 9px',
                background: 'var(--st-info-bg)',
                color: 'var(--st-info-fg)',
                font: '500 13px/1.2 var(--font-body)',
              }}
            >
              <span style={{ font: '500 10.5px/1 var(--font-code)', opacity: '.8' }}>PLACE</span>
              {said(piece.location)}
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 9px',
                background: quarantined ? 'var(--st-bad-bg)' : 'var(--st-info-bg)',
                color: quarantined ? 'var(--st-bad-fg)' : 'var(--st-info-fg)',
                font: '500 13px/1.2 var(--font-code)',
              }}
            >
              BIN {held?.bin.code ?? '—'}
            </span>
          </div>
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
        {facts.map(([k, v]) => (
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
            <span style={{ font: '500 14.5px/1.3 var(--font-code)', wordBreak: 'break-word' }}>
              {v}
            </span>
          </div>
        ))}
      </div>
      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <SectionTitle>Its record at the hub</SectionTitle>
        {events.length === 0 ? (
          <Notice
            tone="info"
            title="This piece hasn’t been received at the hub."
            {...(piece.expected === null
              ? {}
              : { line: `Batch ${short(piece.expected.batch)} at the door expects it.` })}
          />
        ) : (
          <ol
            style={{
              margin: '0',
              padding: '0',
              listStyle: 'none',
              border: '1px solid var(--line)',
              background: 'var(--surface)',
            }}
          >
            {events.map((e) => (
              <li
                key={`${e.t}-${e.at}`}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '20px minmax(0,1fr)',
                  gap: '10px',
                  padding: '12px 14px',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <span
                  style={{
                    width: '11px',
                    height: '11px',
                    marginTop: '5px',
                    borderRadius: '50%',
                    background: e.dot,
                  }}
                />
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      gap: '2px 12px',
                    }}
                  >
                    <span style={{ font: '600 15px/1.35 var(--font-body)' }}>{e.t}</span>
                    <span
                      style={{ font: '400 12.5px/1.5 var(--font-code)', color: 'var(--text-3)' }}
                    >
                      {e.at}
                    </span>
                  </div>
                  {/* A checklist's version is one long word: it wraps rather than widen a phone. */}
                  <span
                    style={{
                      font: '400 13px/1.45 var(--font-code)',
                      color: 'var(--text-2)',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {e.d}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
        <span style={{ font: '400 12.5px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
          Records are never edited. A correction is a new record.
        </span>
      </section>
      <section
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '10px 16px',
          padding: 'var(--card-pad)',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
        }}
      >
        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ font: '600 15px/1.3 var(--font-body)' }}>
            Tag {piece.reference === null ? '—' : tagCode(piece.reference)}
          </span>
          <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
            A reprint keeps the same code. Reprints are recorded in the admin console.
          </span>
        </div>
        {held !== null && held.dispatched === null && (
          <A
            href={`/bins?bin=${held.bin.bin}&move=${piece.piece}`}
            style={{
              height: 'var(--ctl-h)',
              display: 'flex',
              alignItems: 'center',
              padding: '0 16px',
              border: '1.5px solid var(--line-strong)',
              color: 'var(--text)',
              font: '500 14.5px/1 var(--font-body)',
            }}
          >
            Move to another bin
          </A>
        )}
      </section>
    </Main>
  );
}
