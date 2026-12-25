import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, request, type Session } from './api.js';
import { AuthenticatorCode } from './auth.js';
import { useForm, value } from './forms.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';
import './switches.css';

type Current = AdminOutput<'registrationSwitch'>;
interface Props {
  session: Session;
  verified: (until: string) => void;
}
const registration = 'artisan_self_registration';

export function SettingsScreen({ session, verified }: Props) {
  const load = useCallback(() => call('registrationSwitch', null), []);
  const panel = usePanel(load);
  const [saved, show] = useState<{ at: string | null; reason: string }>();
  return (
    <section aria-labelledby="switch-title" className="settings-page">
      <header>
        <div className="grid gap-2">
          <span className="kicker">System</span>
          <h1 id="switch-title">Settings and switches</h1>
        </div>
        <p>
          Turning a feature off stops it for everyone. Each change needs a fresh authenticator code
          and a reason.
        </p>
      </header>
      <div className="settings-list">
        <PanelResult
          data={panel.result}
          retry={panel.reload}
          render={(current) => (
            <Registration
              key={current.changedAt ?? 'missing'}
              {...{ current, session, verified }}
              reload={() => {
                show(undefined);
                panel.reload();
              }}
              saved={saved?.at === current.changedAt ? saved.reason : undefined}
              done={(result, reason) => {
                show({ at: result.changedAt, reason });
                panel.reload();
              }}
            />
          )}
        />
        <article>
          <div className="switch-row">
            <div>
              <h2>
                Custom builds <code>custom_builds</code>
              </h2>
              <p>
                The commission service is not installed. Its switch cannot be read or changed here.
              </p>
            </div>
            <strong className="switch-note">Unavailable</strong>
          </div>
        </article>
      </div>
    </section>
  );
}

function Registration({
  current,
  session,
  verified,
  reload,
  saved,
  done,
}: Props & {
  current: Current;
  reload: () => void;
  saved: string | undefined;
  done: (row: Current, reason: string) => void;
}) {
  const [editing, edit] = useState(false);
  const [attempt, clear] = useState(0);
  const { engaged, changedAt, changedBy, reason } = current;
  const editable = session.permissions.includes('system.flags.edit') && changedAt !== null;
  const form = useForm(async (data) => {
    if (!editable || !changedAt) return;
    const why = value(data, 'reason').trim();
    clear((n) => n + 1);
    // A session renewal must never replay a submitted authenticator code.
    const { result, elevatedUntil } = await request('setRegistrationSwitch', {
      expectedAt: changedAt,
      engaged: !engaged,
      reason: why,
      code: value(data, 'code'),
    });
    verified(elevatedUntil);
    edit(false);
    done(result, why);
  });
  return (
    <article>
      {saved && <Notice>Artisan self-registration turned {engaged ? 'off' : 'on'}.</Notice>}
      <div className="switch-row">
        <div>
          <h2>
            Artisan self-registration <code>{registration}</code>
          </h2>
          <p>
            Controls applications without a visit. Field registration stays available. The public
            application form is not live yet.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Artisan self-registration"
          aria-checked={!engaged}
          aria-expanded={editing}
          disabled={!editable || form.busy}
          onClick={() => {
            edit(!editing);
          }}
        >
          {engaged ? 'Off' : 'On'}
          <span aria-hidden="true" />
        </button>
      </div>
      {changedAt && changedBy ? (
        <div className="switch-record">
          Changed by {changedBy} · <time dateTime={changedAt}>{formatDateTime(changedAt)}</time>
          {(reason ?? saved) ? (
            <span> · “{reason ?? saved}”</span>
          ) : changedBy.startsWith('seed:') ? (
            ' · Initial setting'
          ) : (
            <AuditReason row={current} />
          )}
        </div>
      ) : (
        <Notice error>
          The switch record is missing. Self-registration is stopped until the record is restored.
        </Notice>
      )}
      {editing && editable && (
        <form aria-label="Change artisan self-registration" onSubmit={form.submit}>
          <h3>Turn {engaged ? 'on' : 'off'} artisan self-registration for everyone?</h3>
          <Field
            name="reason"
            label="Reason"
            hint="Kept in the audit trail. Leave out personal details."
            minLength={5}
            maxLength={240}
            required
          />
          <AuthenticatorCode key={attempt} />
          {form.feedback && <Notice error>{form.feedback}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={form.busy} type="submit">
              Turn {engaged ? 'on' : 'off'}
            </Button>
            <Button
              disabled={form.busy}
              variant="secondary"
              onClick={() => {
                edit(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {(!editing || form.feedback) && (
        <div>
          <Button variant="secondary" disabled={form.busy} onClick={reload}>
            Reload switch
          </Button>
        </div>
      )}
    </article>
  );
}

// DM-05 clears the reason on reopening. Only show the audit entry for this exact change.
function AuditReason({ row }: { row: Current }) {
  const load = useCallback(
    () => call('audit', { by: 'entity', entityType: 'artisan_switch', entityId: registration }),
    [],
  );
  const audit = usePanel(load);
  if (audit.result.kind === 'loading') return <span> · Checking the audit trail…</span>;
  const entry =
    audit.result.kind === 'ready'
      ? audit.result.data.lines.find(
          (line) =>
            line.service === 'SVC-02' &&
            line.actor === row.changedBy &&
            line.action === 'registration_changed' &&
            line.after?.['changed_at'] === row.changedAt,
        )
      : undefined;
  const why = entry?.after?.['reason'];
  return (
    <span>{why ? ' · “' + why + '”' : ' · Reason not yet available from the audit trail.'}</span>
  );
}
