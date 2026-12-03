import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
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

export function AuditScreen() {
  const [by, setBy] = useState<Filter['by']>('entity');
  const [results, setResults] = useState<AdminOutput<'audit'>>();
  const [filter, setFilter] = useState<Filter>();
  const [paging, setPaging] = useState(false);
  const [pageError, setPageError] = useState<string>();

  const search = useForm(async (data) => {
    const input = filterFor(data, by);
    setResults(undefined);
    setPageError(undefined);
    setResults(await call('audit', input));
    setFilter(input);
  });

  function more() {
    if (filter === undefined || !results?.next) return;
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

  return (
    <section className="grid gap-5" aria-labelledby="audit-heading">
      <h1 id="audit-heading" className="text-2xl font-semibold">
        Audit trail
      </h1>
      <section className="auth-panel grid gap-4 p-5" aria-labelledby="audit-search">
        <h2 id="audit-search" className="font-semibold">
          Find audit records
        </h2>
        <div className="max-w-sm">
          <Select
            label="Search by"
            value={by}
            onChange={(event) => {
              const choice = event.target.value;
              if (choice === 'person' || choice === 'request' || choice === 'entity') setBy(choice);
            }}
          >
            <option value="entity">Entity</option>
            <option value="person">Person</option>
            <option value="request">Request</option>
          </Select>
        </div>
        {search.feedback !== undefined && <Notice error>{search.feedback}</Notice>}
        <form onSubmit={search.submit} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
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
          <Button type="submit" disabled={search.busy || paging}>
            Search
          </Button>
        </form>
      </section>
      {results !== undefined && (
        <section className="auth-panel grid gap-4 p-5" aria-labelledby="audit-results">
          <h2 id="audit-results" className="font-semibold">
            Records
          </h2>
          {pageError !== undefined && <Notice error>{pageError}</Notice>}
          {results.lines.length === 0 ? (
            <p className="text-sm text-[#57665d]">No records match this search.</p>
          ) : (
            <ol className="divide-y divide-[#e1e7df]">
              {results.lines.map((line) => (
                <AuditRecord key={line.auditRef} line={line} />
              ))}
            </ol>
          )}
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
    </section>
  );
}

function AuditRecord({ line }: { readonly line: AuditLine }) {
  const fields = [
    ['Audit ID', line.auditRef],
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
    <li className="py-3">
      <details>
        <summary className="cursor-pointer break-words text-sm">
          <strong>
            {labelOf(line.entityType)} · {labelOf(line.action)}
          </strong>
          <span className="ml-2 text-[#57665d]">
            {line.service} · {formatDateTime(line.occurredAt)}
          </span>
        </summary>
        <div className="mt-3 grid gap-4">
          <p className="break-all font-mono text-xs">{line.entityId}</p>
          {line.isSynthetic && <p className="text-xs text-[#57665d]">Synthetic record</p>}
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
          {(line.before !== null || line.after !== null) && (
            <Diff before={line.before} after={line.after} />
          )}
        </div>
      </details>
    </li>
  );
}

function Diff({
  before,
  after,
}: {
  readonly before: AuditLine['before'];
  readonly after: AuditLine['after'];
}) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key}>
              <th scope="row">{labelOf(key)}</th>
              <td className="break-all">{before?.[key] ?? '—'}</td>
              <td className="break-all">{after?.[key] ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
