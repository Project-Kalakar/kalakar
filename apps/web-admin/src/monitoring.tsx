import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button } from '@kalakar/ui';
import { call } from './api.js';
import { rupees } from './artisans.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

function measure(title: string, value: string, detail: string) {
  return (
    <div className="auth-panel grid content-start gap-2 p-4">
      <dt className="text-sm font-medium">{title}</dt>
      <dd className="text-2xl font-semibold tabular-nums break-words">{value}</dd>
      <dd className="text-xs text-[#57665d]">{detail}</dd>
    </div>
  );
}
function Business({ data: d }: { readonly data: AdminOutput<'businessMonitor'> }) {
  const { orders: o, supply: s } = d;
  const month = new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(d.month));
  return (
    <div className="grid min-w-0 gap-4">
      <p className="text-sm">
        {d.synthetic ? 'Sample data · ' : ''}Updated {formatDateTime(d.at)}
      </p>
      <h2 className="text-lg font-semibold">{month} · India</h2>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {measure(
          'Average order value',
          o.averageMinor === null ? 'No data' : rupees(o.averageMinor),
          o.paid.toString() + ' paid orders placed in the month',
        )}
        {measure(
          'Return rate',
          o.delivered === 0 ? 'No data' : ((100 * o.returned) / o.delivered).toFixed(1) + '%',
          o.returned.toString() +
            ' of ' +
            o.delivered.toString() +
            ' delivered orders with a received return',
        )}
        {measure(
          'Days to dispatch',
          o.days ?? 'No data',
          'Placement to first dispatch · ' + o.dispatched.toString() + ' orders',
        )}
        {measure(
          'Artisans supplying reliably',
          s === null
            ? 'Unavailable'
            : s.observed === 0
              ? 'No data'
              : s.reliable.toString() + ' of ' + s.observed.toString(),
          s === null
            ? 'Criteria pending review'
            : 'Sample only · every observed piece on time and through first QC',
        )}
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="auth-panel grid content-start gap-3 p-5">
          <h2 className="text-lg font-semibold">Corporate pipeline</h2>
          {d.pipeline === null ? (
            <p>Corporate reporting is off.</p>
          ) : (
            <dl>
              {d.pipeline.map((p) => (
                <div
                  key={p.kind + p.stage}
                  className="flex justify-between gap-3 border-b py-2 text-sm"
                >
                  <dt className="capitalize">
                    {p.kind} · {labelOf(p.stage)}
                  </dt>
                  <dd className="font-semibold tabular-nums">{p.count}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-xs text-[#57665d]">
            Current records by stage. One company may have several records.
          </p>
        </section>
        <section className="auth-panel grid min-w-0 content-start gap-3 p-5">
          <h2 className="text-lg font-semibold">Payouts due within 48 hours</h2>
          {d.due.length === 0 ? (
            <p>None due or overdue.</p>
          ) : (
            <ul className="grid gap-2 text-sm">
              {d.due.map((p) => (
                <li key={p.saga} className="border-b pb-2">
                  <strong>{p.overdue ? 'Overdue' : 'Due'}</strong> · {formatDateTime(p.dueAt)} ·{' '}
                  {labelOf(p.step)}
                  <div className="font-mono text-xs break-all">{p.saga}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="auth-panel grid gap-3 p-5">
        <h2 className="text-lg font-semibold">Stuck processes</h2>
        {d.stuck.length === 0 ? (
          <p>No missed deadlines or open exceptions on active orders and payouts.</p>
        ) : (
          <ul className="grid gap-3 text-sm">
            {d.stuck.map((p) => (
              <li key={p.saga} className="border-b pb-2">
                <strong>
                  {p.engine} · {labelOf(p.step)}
                </strong>
                {p.exception ? ' · Open exception' : ''}
                {p.deadline === null ? '' : ' · Deadline ' + formatDateTime(p.deadline)}
                <div className="font-mono text-xs break-all">{p.saga}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const load = () => call('businessMonitor', null);
export function MonitoringScreen() {
  const { result, reload } = usePanel(load);
  return (
    <section className="grid min-w-0 gap-4" aria-labelledby="monitor-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 id="monitor-title" className="text-2xl font-semibold">
          Monitoring
        </h1>
        <Button variant="secondary" onClick={reload}>
          Refresh
        </Button>
      </div>
      <PanelResult data={result} retry={reload} render={(data) => <Business data={data} />} />
    </section>
  );
}
