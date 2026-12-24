import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button } from '@kalakar/ui';
import { call } from './api.js';
import { rupees } from './artisans.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

function measure(title: string, value: string, detail: string) {
  return (
    <div className="auth-panel measure grid min-w-0 content-start gap-2">
      <dt className="text-sm font-medium">{title}</dt>
      <dd className="text-2xl font-mono font-medium tabular-nums break-words">{value}</dd>
      <dd className="text-xs text-muted">{detail}</dd>
    </div>
  );
}
function Pipeline({ stages }: { readonly stages: AdminOutput<'businessMonitor'>['pipeline'] }) {
  if (stages === null) return <p>Corporate reporting is off.</p>;
  const active = stages.filter((row) => row.count > 0);
  if (!active.length) return <p>No current records.</p>;
  return (
    <>
      <div className="pipeline-bar" aria-hidden="true">
        {active.map((p) => (
          <span key={p.kind + p.stage} style={{ flexGrow: p.count }} />
        ))}
      </div>
      <dl className="pipeline-key">
        {active.map((p) => (
          <div key={p.kind + p.stage}>
            <dt className="capitalize">
              {p.kind} · {labelOf(p.stage)}
            </dt>
            <dd>{p.count}</dd>
          </div>
        ))}
      </dl>
    </>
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
          <Pipeline stages={d.pipeline} />
          <p className="text-xs text-muted">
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
        <p className="text-xs text-muted">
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
        <p className="text-xs text-muted">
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
                  <span className={c.parked > 0 ? 'font-semibold text-refusal' : ''}>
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
function Recovery({ data: d }: { readonly data: AdminOutput<'recoveryMonitor'> }) {
  const { evidence: e, scan, balance, sample } = d;
  const missing = e.state === 'invalid' ? 'Evidence rejected' : 'No verified record';
  const duration =
    e.restoredAt === null || e.restoreStartedAt === null
      ? null
      : Math.ceil((Date.parse(e.restoredAt) - Date.parse(e.restoreStartedAt)) / 60000);
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="recovery-title">
      <h2 id="recovery-title" className="text-lg font-semibold">
        Recovery and daily checks
      </h2>
      <p className="text-sm">
        {d.synthetic ? 'Sample data · ' : ''}Updated {formatDateTime(d.at)}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {measure(
          'Last good backup',
          e.backupAt === null ? missing : formatDateTime(e.backupAt),
          e.reportedAt === null
            ? 'Requires verified off-site evidence'
            : 'Operations report · ' + formatDateTime(e.reportedAt),
        )}
        {measure(
          'Last tested restore',
          e.restoredAt === null ? missing : formatDateTime(e.restoredAt),
          duration === null
            ? 'Requires an isolated deployment drill'
            : 'Full recovery · ' + String(duration) + ' min',
        )}
        {measure(
          'Daily trial balance',
          balance === null
            ? 'No run recorded'
            : balance.balanced && balance.chainVerified
              ? 'Balanced'
              : 'Investigate balance',
          balance === null
            ? 'Due at 00:30 IST'
            : (balance.businessDate < balance.dueDay ? 'Overdue · ' : '') +
                balance.businessDate +
                ' · ' +
                (balance.chainVerified ? 'Posting chain verified' : 'Posting chain failed') +
                ' · ' +
                formatDateTime(balance.ranAt),
        )}
        {measure(
          'Daily provenance sample',
          sample === null
            ? 'No sample recorded'
            : sample.breaks > 0
              ? String(sample.breaks) + ' breaks'
              : 'No breaks found',
          sample === null
            ? 'Due at 03:45 IST'
            : (sample.late ? 'Overdue · ' : '') + formatDateTime(sample.completedAt),
        )}
      </dl>
      <div className="auth-panel grid min-w-0 gap-3 p-5">
        <h3 className="font-semibold">Partition horizon</h3>
        {scan === null ? (
          <p>No completed scan.</p>
        ) : (
          <>
            <p className="text-xs text-muted">
              Last partition month for each table · checked {formatDateTime(scan.checkedAt)}. Review
              from three months before the last month.
            </p>
            {scan.unavailable.map((name) => (
              <p className="break-all text-refusal" key={name}>
                {name} · scan unavailable
              </p>
            ))}
            <ul>
              {scan.tables.map((t) => (
                <li
                  key={t.database + '.' + t.table}
                  className="flex flex-wrap justify-between gap-x-3 border-b py-2 text-sm"
                >
                  <span className="font-mono text-xs break-all">
                    {t.database}.{t.table}
                  </span>
                  <span className={t.short ? 'font-semibold text-refusal' : ''}>
                    {t.short ? 'Review · ' : ''}
                    {t.lastMonth ?? 'No partition'}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
const loadRecovery = () => call('recoveryMonitor', null);
const loadDelivery = () => call('deliveryMonitor', null);
const load = () => call('businessMonitor', null);
export function MonitoringScreen() {
  const { result, reload } = usePanel(load);
  const delivery = usePanel(loadDelivery);
  const recovery = usePanel(loadRecovery);
  return (
    <section className="monitor grid min-w-0" aria-labelledby="monitor-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-2">
          <span className="kicker">System · Stage 4</span>
          <h1 id="monitor-title" className="text-2xl font-semibold">
            Monitoring
          </h1>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            reload();
            delivery.reload();
            recovery.reload();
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
      <PanelResult
        data={recovery.result}
        retry={recovery.reload}
        render={(data) => <Recovery data={data} />}
      />
    </section>
  );
}
