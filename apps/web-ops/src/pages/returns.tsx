import { useRef, useState } from 'react';
import { call, problemOf } from '../api.js';
import { dayTime, short } from '../kh.js';
import { Head, Main, useLoad } from '../page.js';
import { DataTable, Notice, type Row } from '../parts.js';
import { useDesk } from '../shell.js';
import './returns.css';

const CLAIM = {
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
  const { session } = useDesk();
  if (!session.permissions.includes('hub.intake'))
    return (
      <Main label="Hub · Returns">
        <Notice tone="error" title="Intake permission is required to inspect returns." />
      </Main>
    );
  return (
    <ReceiptDesk key={session.userRef + String(session.isSynthetic)} sample={session.isSynthetic} />
  );
}

function ReceiptDesk({ sample }: { readonly sample: boolean }) {
  const [revision, refresh] = useState(0);
  const [busy, lock] = useState(false);
  const [said, report] = useState<Said>();
  const top = useRef<HTMLDivElement>(null);
  function reload() {
    refresh((n) => n + 1);
    top.current?.focus();
  }
  return (
    <Main label="Hub · Returns" gap="16px">
      <div ref={top} tabIndex={-1} className="receipt-anchor">
        <Head
          kicker="Follow-up · Approved returns"
          title="Returns"
          aside={
            <button
              className="receipt-control"
              type="button"
              disabled={busy}
              onClick={() => {
                report(undefined);
                reload();
              }}
            >
              Refresh returns
            </button>
          }
        />
      </div>
      {said && <Notice {...said} />}
      <Inspections
        key={revision}
        sample={sample}
        busy={busy}
        lock={lock}
        report={report}
        reload={reload}
      />
    </Main>
  );
}

// Remount on refresh. A successful receipt must disappear even if the
// following list request fails. Never repeat the write to retry a read.
function Inspections({
  sample,
  busy,
  lock,
  report,
  reload,
}: {
  readonly sample: boolean;
  readonly busy: boolean;
  readonly lock: (value: boolean) => void;
  readonly report: (value: Said | undefined) => void;
  readonly reload: () => void;
}) {
  const loaded = useLoad(() => call('returns', null), []);
  const [chosen, select] = useState('');
  const [uncertain, block] = useState(false);
  const card = useRef<HTMLElement>(null);
  const items = loaded.data ?? [];
  if (items.some((row) => row.isSynthetic !== sample || row.decidedAt === null)) {
    return (
      <Notice
        tone="error"
        title="The queue could not be verified. Refresh returns before inspecting."
      />
    );
  }
  const selected = items.find((r) => r.request === chosen) ?? items[0];
  const rows: Row[] = items.map((r) => {
    const open = () => {
      if (busy) return;
      select(r.request);
      requestAnimationFrame(() => {
        card.current?.focus({ preventScroll: true });
        card.current?.scrollIntoView({ block: 'start' });
      });
    };
    return {
      key: r.request,
      hi: r.request === selected?.request,
      open,
      cells: {
        p: { t: 'id', v: r.piece },
        o: { t: 'id', v: r.order },
        c: CLAIM[r.claim],
        d: { t: 'mono', v: dayTime(r.decidedAt) },
        inspect: {
          t: 'acts',
          acts: [{ label: 'Inspect', title: 'Inspect ' + r.piece, on: open, off: busy }],
        },
      },
    };
  });
  async function receive(confirmed: boolean) {
    if (!selected || busy || uncertain) return;
    lock(true);
    report(undefined);
    try {
      await call('receiveReturn', { request: selected.request, confirmed });
      report({
        tone: 'success',
        title: confirmed
          ? `${short(selected.piece)} received: the claim held.`
          : `${short(selected.piece)} received: the claim did not hold.`,
        code: '',
        refNo: '',
      });
      reload();
    } catch (failure) {
      block(true);
      const p = problemOf(failure);
      report({
        tone: 'error',
        title: p.title + ' Refresh returns to check receipt before trying again.',
        code: p.code,
        refNo: short(p.ref),
      });
    } finally {
      lock(false);
    }
  }
  return (
    <div className="receipt-grid">
      <section className="receipt-queue">
        <h2>Returns to receive</h2>
        {loaded.data !== null && (
          <p>
            Oldest requests first · {items.length === 200 ? 'First 200' : String(items.length)}{' '}
            shown · IST
          </p>
        )}
        <div className="receipt-scroll">
          <DataTable
            label="Returns to receive"
            cols={[
              { k: 'p', l: 'Piece' },
              { k: 'o', l: 'Order' },
              { k: 'c', l: 'Claim' },
              { k: 'd', l: 'Approved' },
              { k: 'inspect', l: 'Review' },
            ]}
            rows={rows}
            state={loaded.state}
            errCode={loaded.code}
            errRef={loaded.refNo}
            onRetry={reload}
            emptyTitle="No approved return is on its way back."
            emptyLine="Approved returns appear here until the piece arrives."
            minW="620px"
            breakAt={1200}
          />
        </div>
      </section>
      {selected && (
        <section
          className="receipt-card receipt-anchor"
          ref={card}
          tabIndex={-1}
          aria-label={'Receive ' + selected.piece}
        >
          <div>
            <span>Inspect on arrival{sample ? ' · Sample' : ''}</span>
            <h2>{selected.piece}</h2>
          </div>
          <dl>
            <dt>Order</dt>
            <dd>{selected.order}</dd>
            <dt>Delivered</dt>
            <dd>{dayTime(selected.deliveredAt)} IST</dd>
            <dt>Approved</dt>
            <dd>{dayTime(selected.decidedAt)} IST</dd>
          </dl>
          <div className="receipt-claim">
            <span>Buyer’s claim</span>
            <h3>{CLAIM[selected.claim]}</h3>
          </div>
          <p>
            Match the piece code to its tag. Inspect the returned piece before recording your
            finding.
          </p>
          <div className="receipt-actions">
            <button
              className="receipt-control"
              type="button"
              disabled={busy || uncertain}
              onClick={() => {
                void receive(true);
              }}
            >
              Claim confirmed
            </button>
            <button
              className="receipt-control"
              type="button"
              disabled={busy || uncertain}
              onClick={() => {
                void receive(false);
              }}
            >
              Claim not confirmed
            </button>
          </div>
          {uncertain && (
            <Notice tone="error" title="Refresh returns before recording another receipt." />
          )}
          <p>
            Either choice records receipt. Confirmed transit damage still pays the artisan in full.
            The buyer’s refund follows the credit note.
          </p>
        </section>
      )}
    </div>
  );
}
