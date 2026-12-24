import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import './audit.css';
import { useState } from 'react';
import { call, errorMessage } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, labelOf } from './panel.js';

type Filter = AdminInput<'audit'>;
type AuditLine = AdminOutput<'audit'>['lines'][number];

function filterFor(data: FormData, by: Filter['by']): Filter {
  switch (by) {
    case 'entity':
      return { by, entityType: value(data, 'entityType'), entityId: value(data, 'entityId') };
    case 'person': {
      const role = value(data, 'as');
      return {
        by,
        person: value(data, 'person'),
        as: role === 'on_behalf_of' || role === 'approver' ? role : 'actor',
      };
    }
    case 'request':
      return { by, correlationId: value(data, 'correlationId') };
  }
}

const indiaDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Kolkata',
});

function scopeOf(input: Filter) {
  switch (input.by) {
    case 'entity':
      return input.entityType + ' · ' + input.entityId;
    case 'person':
      return labelOf(input.as) + ' · ' + input.person;
    case 'request':
      return input.correlationId;
  }
}

export function AuditScreen() {
  const [revision, setRevision] = useState(0);
  return (
    <section aria-labelledby="audit-heading" className="audit-page">
      <header>
        <div className="grid gap-2">
          <span className="kicker">People and safety</span>
          <h1 id="audit-heading">Audit trail</h1>
        </div>
        <p>
          <span>Read only</span> Records can’t be edited or deleted.
        </p>
      </header>
      <AuditSearch
        key={revision}
        clear={() => {
          setRevision((n) => n + 1);
        }}
      />
    </section>
  );
}

function AuditSearch({ clear }: { readonly clear: () => void }) {
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [by, setBy] = useState<Filter['by']>('entity');
  const [results, setResults] = useState<AdminOutput<'audit'>>();
  const [filter, setFilter] = useState<Filter>();
  const [paging, setPaging] = useState(false);
  const [pageError, setPageError] = useState<string>();

  const search = useForm(async (data) => {
    const input = filterFor(data, by);
    setResults(undefined);
    setAction('');
    setFrom('');
    setTo('');
    setPageError(undefined);
    setResults(await call('audit', input));
    setFilter(input);
  });

  function more() {
    if (paging || search.busy || filter === undefined || !results?.next) return;
    setPaging(true);
    setPageError(undefined);
    void call('audit', { ...filter, after: results.next })
      .then((page) => {
        setResults({ lines: [...results.lines, ...page.lines], next: page.next });
      })
      .catch((error: unknown) => {
        setPageError(errorMessage(error));
      })
      .finally(() => {
        setPaging(false);
      });
  }

  const lines = results?.lines ?? [];
  const invalid = from !== '' && to !== '' && from > to;
  const shown = lines.filter((line) => {
    const day = indiaDay.format(new Date(line.occurredAt));
    return (
      (action === '' || action === line.action) &&
      (from === '' || day >= from) &&
      (to === '' || day <= to)
    );
  });
  return (
    <>
      <section className="auth-panel audit-search" aria-labelledby="audit-search">
        <h2 id="audit-search" className="font-semibold">
          Find audit records
        </h2>
        {search.feedback !== undefined && <Notice error>{search.feedback}</Notice>}
        <form onSubmit={search.submit}>
          <Select
            label="Search by"
            value={by}
            disabled={search.busy || paging}
            onChange={(event) => {
              const choice = event.target.value;
              if (choice === 'person' || choice === 'request' || choice === 'entity') setBy(choice);
            }}
          >
            <option value="entity">Entity</option>
            <option value="person">Person</option>
            <option value="request">Request</option>
          </Select>
          {by === 'entity' && (
            <>
              <Field name="entityType" label="Entity type" pattern="[a-z][a-z_]*" required />
              <Field name="entityId" label="Entity ID" required />
            </>
          )}
          {by === 'person' && (
            <>
              <Field name="person" label="Person or system ID" required />
              <Select label="Role in the action" name="as">
                <option value="actor">Actor</option>
                <option value="on_behalf_of">On behalf of</option>
                <option value="approver">Approver</option>
              </Select>
            </>
          )}
          {by === 'request' && (
            <Field
              name="correlationId"
              label="Correlation ID"
              pattern="req_[0-7][0-9A-HJKMNP-TV-Z]{25}"
              required
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={search.busy || paging}>
              Search
            </Button>
            <Button variant="secondary" onClick={clear}>
              Clear
            </Button>
          </div>
        </form>
      </section>
      {search.busy && <p role="status">Finding records…</p>}
      {results && filter && (
        <section className="grid min-w-0 gap-4" aria-labelledby="audit-results">
          <div className="auth-panel audit-search">
            <h2 id="audit-results" className="font-semibold break-all">
              Records · {scopeOf(filter)}
            </h2>
            {lines.length > 0 && (
              <>
                <div className="audit-refine">
                  <Select
                    label="Action"
                    value={action}
                    onChange={(event) => {
                      setAction(event.target.value);
                    }}
                  >
                    <option value="">Any action</option>
                    {[...new Set(lines.map((line) => line.action))].sort().map((item) => (
                      <option value={item} key={item}>
                        {item}
                      </option>
                    ))}
                  </Select>
                  <Field
                    type="date"
                    label="From (IST)"
                    value={from}
                    onChange={(event) => {
                      setFrom(event.target.value);
                    }}
                  />
                  <Field
                    type="date"
                    label="To (IST)"
                    value={to}
                    onChange={(event) => {
                      setTo(event.target.value);
                    }}
                  />
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setFrom('');
                      setTo('');
                      setAction('');
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
                <output>
                  {shown.length} of {lines.length} loaded records
                  {results.next !== null ? ' · Older records available' : ''}
                </output>
                {invalid && <Notice error>From must be on or before To.</Notice>}
              </>
            )}
          </div>
          {!invalid &&
            (shown.length === 0 ? (
              <p className="auth-panel p-5">
                {lines.length === 0
                  ? 'No records match this search.'
                  : 'No loaded records match these filters.'}
              </p>
            ) : (
              <div className="audit-table auth-panel">
                <div className="audit-columns" aria-hidden="true">
                  {[
                    'When',
                    'Who',
                    'Action',
                    'Entity',
                    'Permission',
                    'Elevation',
                    'What changed',
                    'Reference',
                  ].map((name) => (
                    <span key={name}>{name}</span>
                  ))}
                </div>
                <ol>
                  {shown.map((line) => (
                    <AuditRecord key={line.auditRef} line={line} />
                  ))}
                </ol>
              </div>
            ))}
          {pageError !== undefined && <Notice error>{pageError}</Notice>}
          {results.next !== null && (
            <Button
              variant="secondary"
              onClick={more}
              disabled={paging}
              className="justify-self-start"
            >
              Load older records
            </Button>
          )}
        </section>
      )}
    </>
  );
}

function changes(line: AuditLine) {
  return [...new Set([...Object.keys(line.before ?? {}), ...Object.keys(line.after ?? {})])].sort();
}
function choice(data: AuditLine['before'], key: string) {
  return data && Object.hasOwn(data, key) ? (data[key] ?? '—') : '—';
}

function Reference({ value }: { readonly value: string }) {
  if (value.length <= 18) return <span>{value}</span>;
  return (
    <span title={value}>
      {value.slice(0, 9)}…{value.slice(-4)}
    </span>
  );
}

function AuditRecord({ line }: { readonly line: AuditLine }) {
  const changed = changes(line);
  const fields = [
    ['Audit ID', line.auditRef],
    ['Service', line.service],
    ['Action', line.action],
    ['Entity type', line.entityType],
    ['Change kind', labelOf(line.changeKind)],
    ['Occurred', formatDateTime(line.occurredAt)],
    ['Recorded', formatDateTime(line.recordedAt)],
    ['Actor', line.actor],
    ['On behalf of', line.onBehalfOf],
    ['Approved by', line.approvedBy],
    ['Permission', line.permissionUsed],
    ['Granted via', labelOf(line.grantedVia)],
    ['Role ID', line.roleId],
    ['Session ID', line.sessionId],
    ['Elevation', labelOf(line.elevation)],
    ['Elevation ID', line.elevationId],
    ['Correlation ID', line.correlationId],
    ['Causing event', line.causationId],
  ] as const;
  return (
    <li>
      <details>
        <summary className="audit-columns">
          <span>
            <small>When</small>
            <span>
              {formatDateTime(line.occurredAt)}
              {line.isSynthetic && <em>Sample</em>}
            </span>
          </span>
          <span>
            <small>Who</small>
            <span>
              <Reference value={line.actor} />
              {line.onBehalfOf && (
                <em>
                  for <Reference value={line.onBehalfOf} />
                </em>
              )}
            </span>
          </span>
          <span>
            <small>Action</small>
            <strong>
              {labelOf(line.entityType)} · {labelOf(line.action)}
            </strong>
          </span>
          <span>
            <small>Entity</small>
            <Reference value={line.entityId} />
          </span>
          <span>
            <small>Permission</small>
            <span>{line.permissionUsed}</span>
          </span>
          <span>
            <small>Elevation</small>
            <span>
              <span className="audit-level" data-level={line.elevation}>
                {line.elevation === 'dual_control' ? 'two-person' : labelOf(line.elevation)}
              </span>
              {line.approvedBy && (
                <em>
                  approved by <Reference value={line.approvedBy} />
                </em>
              )}
            </span>
          </span>
          <span>
            <small>What changed</small>
            <span>
              {changed.length === 0
                ? '—'
                : changed.map((key) => (
                    <span key={key} className="block">
                      {labelOf(key)} <del>{choice(line.before, key)}</del> →{' '}
                      <ins>{choice(line.after, key)}</ins>
                    </span>
                  ))}
            </span>
          </span>
          <span>
            <small>Reference</small>
            <span>
              <Reference value={line.correlationId} />
              <em className="audit-toggle">Details</em>
            </span>
          </span>
        </summary>
        <div className="audit-details grid gap-4">
          <p className="break-all font-mono text-xs">{line.entityId}</p>
          {line.isSynthetic && <p className="text-xs text-muted">Synthetic record</p>}
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            {fields.map(
              ([label, text]) =>
                text !== null && (
                  <div key={label}>
                    <dt className="font-semibold">{label}</dt>
                    <dd className="break-all">{text}</dd>
                  </div>
                ),
            )}
          </dl>
        </div>
      </details>
    </li>
  );
}
