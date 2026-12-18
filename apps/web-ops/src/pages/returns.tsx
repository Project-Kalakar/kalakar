import { useState } from 'react';
import { call, problemOf } from '../api.js';
import { dayTime, short } from '../kh.js';
import { Head, Main, useLoad } from '../page.js';
import { DataTable, Notice, type Row } from '../parts.js';
import { useDesk } from '../shell.js';

// Returns coming back (decision 0103; F-14, DM-12 §09): each return a person approved, until the hub
// receives the piece and says whether the claim held. No design exists for this page yet: it is built
// from the Shipments and Exceptions pages' own parts, to be restyled when the founder designs it.
const CLAIM: Readonly<Record<string, string>> = {
  'RET.DAMAGED_IN_TRANSIT': 'Damaged in transit',
  'RET.MISDESCRIBED': 'Not as described',
};

interface Said {
  readonly tone: 'success' | 'error';
  readonly title: string;
  readonly code: string;
  readonly refNo: string;
}

export function Returns() {
  useDesk();
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const loaded = useLoad(() => call('returns', null), []);
  const all = loaded.data ?? [];
  const selected = all.find(({ request }) => request === chosen) ?? all[0];
  const rows: Row[] = all.map((r) => ({
    key: r.request,
    open: () => {
      setChosen(r.request);
    },
    cells: {
      p: { t: 'id', v: r.piece },
      o: { t: 'id', v: r.order },
      c: CLAIM[r.claim] ?? r.claim,
      d: { t: 'mono', v: dayTime(r.decidedAt ?? r.requestedAt) },
    },
  }));
  const receive = (confirmed: boolean) => {
    if (selected === undefined || busy) return;
    setBusy(true);
    call('receiveReturn', { request: selected.request, confirmed })
      .then(() => {
        setSaid({
          tone: 'success',
          title: confirmed
            ? `${short(selected.piece)} received: the claim held.`
            : `${short(selected.piece)} received: the claim did not hold.`,
          code: '',
          refNo: '',
        });
        setChosen('');
        loaded.reload();
      })
      .catch((failure: unknown) => {
        const p = problemOf(failure);
        setSaid({ tone: 'error', title: p.title, code: p.code, refNo: short(p.ref) });
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const button = (danger: boolean) => ({
    height: 'var(--ctl-h)',
    border: `1.5px solid ${danger ? 'var(--danger)' : 'var(--text)'}`,
    background: 'transparent',
    color: danger ? 'var(--danger)' : 'var(--text)',
    font: '500 14.5px/1 var(--font-body)',
    opacity: busy ? 0.45 : 1,
  });
  return (
    <Main label="Hub · Returns" gap="16px">
      <Head kicker="Follow-up · approved returns on their way back" title="Returns" />
      {said !== null && (
        <Notice tone={said.tone} title={said.title} code={said.code} refNo={said.refNo} />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section style={{ flex: '1.6 1 420px', minWidth: '0' }}>
          <DataTable
            label="Returns to receive"
            cols={[
              { k: 'p', l: 'Piece' },
              { k: 'o', l: 'Order' },
              { k: 'c', l: 'Claim' },
              { k: 'd', l: 'Approved', ph: false },
            ]}
            rows={rows}
            state={loaded.state === 'error' || loaded.state === 'loading' ? loaded.state : 'ready'}
            errCode={loaded.code}
            errRef={loaded.refNo}
            onRetry={loaded.reload}
            emptyTitle="No approved return is on its way back."
            emptyLine="A return a person approves in the admin console waits here until the piece arrives."
            minW="560px"
          />
        </section>
        {selected !== undefined && (
          <section
            aria-label={`Receive ${selected.piece}`}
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
            <span
              style={{
                font: '500 10.5px/1.2 var(--font-code)',
                letterSpacing: '.1em',
                textTransform: 'uppercase',
                color: 'var(--text-3)',
              }}
            >
              {CLAIM[selected.claim] ?? selected.claim}
            </span>
            <span style={{ font: '600 20px/1.2 var(--font-code)', overflowWrap: 'anywhere' }}>
              {selected.piece}
            </span>
            <span
              style={{
                font: '400 13px/1.4 var(--font-body)',
                color: 'var(--text-2)',
                overflowWrap: 'anywhere',
              }}
            >
              {`Order ${selected.order} · delivered ${dayTime(selected.deliveredAt)}`}
              {selected.isSynthetic ? ' · test account' : ''}
            </span>
            <span style={{ font: '400 14px/1.45 var(--font-body)' }}>
              Inspect the piece as it came back. Did the buyer’s claim hold?
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  receive(true);
                }}
                style={button(false)}
              >
                Claim confirmed
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  receive(false);
                }}
                style={button(true)}
              >
                Claim not confirmed
              </button>
            </div>
            <span style={{ font: '400 12px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
              A confirmed transit damage still pays its maker in full. The buyer’s refund follows
              the credit note, which waits for the accountant’s rates.
            </span>
          </section>
        )}
      </div>
    </Main>
  );
}
