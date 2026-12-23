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

function Delivery({ data: d }: { readonly data: AdminOutput<'deliveryMonitor'> }) {
  const p = d.payments;
  const queued = d.sources.reduce((n, s) => n + (s.counts?.unsent ?? 0), 0);
  const parked = d.sources.reduce((n, s) => n + (s.counts?.parked ?? 0), 0);
  const partial = d.sources.some((s) => s.counts === null);
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="delivery-title">
      <h2 id="delivery-title" className="text-lg font-semibold">
        Payments and event delivery
      </h2>
      <p className="text-sm">
        {d.synthetic ? 'Sample data · ' : ''}Updated {formatDateTime(d.at)}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {measure(
          'Message backlog',
          d.sources.length === 0
            ? 'No sources'
            : String(queued) + ' queued · ' + String(parked) + ' parked',
          partial ? 'Partial count · some sources unavailable' : 'All connected outboxes',
        )}
        {measure(
          'Failed payments · 24 h',
          p.attempts === 0 ? 'No attempts' : String(p.failed) + ' of ' + String(p.attempts),
          'Currently failed among attempts started in the last 24 hours',
        )}
        {measure(
          'Rejected payment webhooks · 24 h',
          String(p.signature + p.stale + p.unknown),
          String(p.signature) +
            ' bad signature · ' +
            String(p.stale) +
            ' stale · ' +
            String(p.unknown) +
            ' unknown · ' +
            String(p.duplicates) +
            ' duplicates excluded',
        )}
      </dl>
      <div className="auth-panel grid content-start gap-3 p-5">
        <h3 className="font-semibold">Webhook responses</h3>
        <p className="text-xs text-[#57665d]">
          On this host since {formatDateTime(d.observingSince)} · up to 24 hours. Payment refusals
          can also appear in the register above.
        </p>
        {d.hooks.map((h) => (
          <p key={h.service} className="text-sm capitalize">
            {h.service} · {h.refused} refused (4xx) · {h.errors} errors (5xx or interrupted)
          </p>
        ))}
      </div>
      <div className="auth-panel grid min-w-0 gap-2 p-5">
        <h3 className="font-semibold">Outbox lag</h3>
        <p className="text-xs text-[#57665d]">
          Age of the oldest queued event at refresh. Parked events need investigation.
        </p>
        <ul>
          {d.sources.map(({ service, counts: c }) => (
            <li
              key={service}
              className="flex flex-wrap justify-between gap-x-3 border-b py-2 text-sm tabular-nums"
            >
              <strong>{service}</strong>
              {c === null ? (
                <span role="status">Unavailable</span>
              ) : (
                <span>
                  {c.unsent} queued ·{' '}
                  <span className={c.parked > 0 ? 'font-semibold text-[#862b20]' : ''}>
                    {c.parked} parked
                  </span>{' '}
                  ·{' '}
                  {c.lagSeconds === null
                    ? c.unsent === 0
                      ? 'Idle'
                      : 'Lag unavailable'
                    : String(c.lagSeconds) + ' s'}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
const loadDelivery = () => call('deliveryMonitor', null);
const load = () => call('businessMonitor', null);
export function MonitoringScreen() {
  const { result, reload } = usePanel(load);
  const delivery = usePanel(loadDelivery);
  return (
    <section className="grid min-w-0 gap-4" aria-labelledby="monitor-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 id="monitor-title" className="text-2xl font-semibold">
          Monitoring
        </h1>
        <Button
          variant="secondary"
          onClick={() => {
            reload();
            delivery.reload();
          }}
        >
          Refresh
        </Button>
      </div>
      <PanelResult data={result} retry={reload} render={(data) => <Business data={data} />} />
      <PanelResult
        data={delivery.result}
        retry={delivery.reload}
        render={(data) => <Delivery data={data} />}
      />
    </section>
  );
}
