import { Button } from '@kalakar/ui';
import type { AdminOutput } from '@kalakar/contracts/admin';
import { call, type Session } from './api.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

type Open = (key: string) => void;
type Report = AdminOutput<'overview'>;
const today = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});
const load = () => call('overview', null);

function Tiles({
  report,
  open,
  session,
}: {
  readonly report: Report;
  readonly open: Open;
  readonly session: Session;
}) {
  const { approvals, media, payouts, returns } = report;
  if (report.synthetic !== session.isSynthetic)
    return <p role="alert">Session changed. Reload the console.</p>;
  function tile(
    key: string,
    title: string,
    category: string,
    count: number | null,
    detail: string,
  ) {
    return (
      <button
        type="button"
        className="queue"
        onClick={() => {
          open(key);
        }}
      >
        <span>
          {title}
          <small>{category}</small>
        </span>
        <strong>{count ?? 'Unavailable'}</strong>
        <span>{count === null ? 'Open the desk to check.' : detail}</span>
      </button>
    );
  }
  return (
    <>
      <p className="updated">Updated {formatDateTime(report.at)}</p>
      <div className="queues">
        {session.mayApprove &&
          approvals !== undefined &&
          tile(
            'approvals',
            'Waiting for your decision',
            'two-person',
            approvals?.waiting ?? null,
            approvals === null
              ? ''
              : 'Your requests ready to complete · ' + String(approvals.ready),
          )}
        {session.permissions.includes('media.review') &&
          media !== undefined &&
          tile(
            'media',
            'Pictures to review',
            'pictures',
            media?.waiting ?? null,
            media === null ? '' : 'Your uploads needing another reviewer · ' + String(media.own),
          )}
        {session.permissions.includes('payout.view') &&
          payouts !== undefined &&
          tile(
            'payouts',
            'Payouts due within 48 hours',
            'due',
            payouts?.due ?? null,
            payouts === null ? '' : 'Includes ' + String(payouts.overdue) + ' overdue',
          )}
        {session.permissions.includes('order.view') &&
          returns !== undefined &&
          tile(
            'returns',
            'Returns to decide',
            'orders',
            returns,
            'Current queue page · oldest first',
          )}
      </div>
    </>
  );
}

function Waiting({ session, open }: { readonly session: Session; readonly open: Open }) {
  const { result, reload } = usePanel(load);
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="waiting-title">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold" id="waiting-title">
          Waiting for you
        </h2>
        <Button variant="secondary" onClick={reload}>
          Refresh counts
        </Button>
      </div>
      <PanelResult
        data={result}
        retry={reload}
        render={(report) => <Tiles report={report} open={open} session={session} />}
      />
    </section>
  );
}

export function Overview({
  session,
  open,
  now,
}: {
  readonly session: Session;
  readonly open: Open;
  readonly now: number;
}) {
  const queues =
    session.mayApprove ||
    ['order.view', 'media.review', 'payout.view'].some((key) => session.permissions.includes(key));
  return (
    <section className="overview" aria-labelledby="admin-title">
      <div className="overview-heading">
        <div className="grid gap-2">
          <span className="kicker">Workspace · {today.format(now)}</span>
          <h1 id="admin-title">Admin console</h1>
        </div>
        <div className="grid gap-1 text-right">
          <span className="kicker">Signed in as</span>
          <span className="break-all font-mono text-xs">{session.userRef}</span>
        </div>
      </div>
      {session.isSynthetic && (
        <p className="sample-note">You’re working with sample data. Use invented details only.</p>
      )}
      {queues ? <Waiting open={open} session={session} /> : <p>Choose a section to start work.</p>}
    </section>
  );
}
