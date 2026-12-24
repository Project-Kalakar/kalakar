import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import './staff.css';
import { useEffect, useRef, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, labelOf, PanelResult, Reveal, usePanel } from './panel.js';

type Member = AdminOutput<'staff'>[number];
type Role = AdminOutput<'roles'>[number];

const loadStaff = () => call('staff', null);
const loadRoles = () => call('roles', null);
const loadInvitations = () => call('pendingInvitations', null);

interface StaffProps {
  readonly session: Session;
  readonly stepUp: () => void;
}

const noInvitations = () => Promise.resolve([]);
type View = 'staff' | 'pending' | 'roles' | 'invite';

export function StaffScreen({ session, stepUp }: StaffProps) {
  const staff = usePanel(loadStaff);
  const roles = usePanel(loadRoles);
  const canInvite = session.permissions.includes('system.user.invite');
  const pending = usePanel(canInvite ? loadInvitations : noInvitations);
  const [view, setView] = useState<View>('staff');
  const count = (n: number | undefined) =>
    n === undefined ? null : <span aria-hidden="true">{n}</span>;
  const invite = view === 'invite';
  return (
    <section className="staff-page" aria-labelledby="staff-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">People and safety</span>
          <h1 id="staff-heading">Staff and roles</h1>
        </div>
        {canInvite && (
          <Button
            aria-pressed={invite}
            onClick={() => {
              setView(invite ? 'staff' : 'invite');
            }}
          >
            {invite ? 'Back to staff' : 'Invite staff'}
          </Button>
        )}
      </header>
      <div className="desk-tabs" role="group" aria-label="Staff and roles views">
        <button
          type="button"
          aria-pressed={view === 'staff'}
          onClick={() => {
            setView('staff');
          }}
        >
          Staff {count(staff.result.kind === 'ready' ? staff.result.data.length : undefined)}
        </button>
        {canInvite && (
          <button
            type="button"
            aria-pressed={view === 'pending'}
            onClick={() => {
              setView('pending');
            }}
          >
            Your pending invitations{' '}
            {count(pending.result.kind === 'ready' ? pending.result.data.length : undefined)}
          </button>
        )}
        <button
          type="button"
          aria-pressed={view === 'roles'}
          onClick={() => {
            setView('roles');
          }}
        >
          Roles {count(roles.result.kind === 'ready' ? roles.result.data.length : undefined)}
        </button>
      </div>
      {view === 'staff' && (
        <PanelResult
          data={staff.result}
          retry={staff.reload}
          render={(people) => (
            <Roster
              people={people}
              roles={roles.result.kind === 'ready' ? roles.result.data : []}
              session={session}
              stepUp={stepUp}
              refresh={staff.reload}
            />
          )}
        />
      )}
      {view === 'roles' && (
        <PanelResult
          data={roles.result}
          retry={roles.reload}
          render={(data) => <Roles roles={data} />}
        />
      )}
      {canInvite && invite && (
        <PanelResult
          data={roles.result}
          retry={roles.reload}
          render={(data) => (
            <Invite
              roles={data.filter((role) => role.invitable)}
              stepUp={stepUp}
              refresh={pending.reload}
              done={() => {
                setView('pending');
              }}
            />
          )}
        />
      )}
      {canInvite && view === 'pending' && (
        <Pending
          pending={pending}
          canRead={session.permissions.includes('privacy.token.detokenize')}
          stepUp={stepUp}
        />
      )}
    </section>
  );
}

const states = ['active', 'suspended', 'locked', 'pending_activation', 'closed'] as const;

function Roster({
  people,
  roles,
  session,
  stepUp,
  refresh,
}: StaffProps & {
  readonly people: readonly Member[];
  readonly roles: readonly Role[];
  readonly refresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState('');
  const [selected, setSelected] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const canAssign = session.permissions.includes('system.role.assign');
  const canSuspend = session.permissions.includes('system.user.suspend');
  const canRead = session.permissions.includes('privacy.token.detokenize');
  const actions = canAssign || canSuspend;
  const filtered = people.filter(
    (person) =>
      (state === '' || state === person.status) &&
      person.userRef.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const member = filtered.find(
    (person) =>
      person.userRef === selected &&
      person.userRef !== session.userRef &&
      person.status !== 'closed',
  );
  return (
    <>
      <div className="staff-filters">
        <input
          aria-label="Filter by account ID"
          placeholder="Filter by account ID"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(undefined);
          }}
        />
        <select
          aria-label="Filter by state"
          value={state}
          onChange={(event) => {
            setState(event.target.value);
            setSelected(undefined);
          }}
        >
          <option value="">All states</option>
          {states.map((status) => (
            <option key={status} value={status}>
              {labelOf(status)}
            </option>
          ))}
        </select>
        <output>
          {filtered.length} of {people.length} accounts
        </output>
      </div>
      {actions && member !== undefined && (
        <Manage
          key={member.userRef + ':' + member.status + ':' + member.roles.join(',')}
          member={member}
          roles={roles}
          canAssign={canAssign}
          canSuspend={canSuspend}
          stepUp={stepUp}
          onChange={refresh}
          onClose={() => {
            setSelected(undefined);
            opener.current?.focus();
          }}
        />
      )}
      {filtered.length === 0 ? (
        <p className="auth-panel p-5">No accounts match.</p>
      ) : (
        <div className="auth-panel">
          <table className="staff-roster" aria-label="Staff accounts">
            <thead>
              <tr>
                <th scope="col">Account ID</th>
                {canRead && <th scope="col">Name</th>}
                <th scope="col">Roles</th>
                <th scope="col">State</th>
                {actions && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((person) => (
                <tr key={person.userRef}>
                  <td>
                    <span aria-hidden="true">Account ID</span>
                    <code>{person.userRef}</code>
                  </td>
                  {canRead && (
                    <td>
                      <span aria-hidden="true">Name</span>
                      <StaffName userRef={person.userRef} stepUp={stepUp} />
                    </td>
                  )}
                  <td>
                    <span aria-hidden="true">Roles</span>
                    <div className="staff-tags">
                      {person.roles.length === 0
                        ? '—'
                        : person.roles.map((role) => (
                            <code key={role} data-role={role}>
                              {role}
                            </code>
                          ))}
                    </div>
                  </td>
                  <td>
                    <span aria-hidden="true">State</span>
                    <span className="staff-status" data-state={person.status}>
                      {labelOf(person.status)}
                    </span>
                  </td>
                  {actions && (
                    <td>
                      {person.userRef === session.userRef ? (
                        <small>This is you</small>
                      ) : (
                        person.status !== 'closed' && (
                          <Button
                            variant="secondary"
                            onClick={(event) => {
                              opener.current = event.currentTarget;
                              setSelected(person.userRef);
                            }}
                          >
                            Manage
                          </Button>
                        )
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const level = { standard: 'Standard', step_up: 'Step-up', dual_control: 'Two-person' };

function Roles({ roles }: { readonly roles: readonly Role[] }) {
  return (
    <div className="auth-panel role-list">
      {roles.map((role) => (
        <details key={role.name} className="px-5 py-4">
          <summary className="cursor-pointer font-semibold">{role.name}</summary>
          <p className="my-3 text-sm text-muted">{role.description}</p>
          {Object.entries(Object.groupBy(role.permissions, (key) => key.split('.')[0] ?? key)).map(
            ([group, keys]) => (
              <section key={group}>
                <h2 className="kicker">{group}</h2>
                <ul>
                  {keys?.map((key) => {
                    const sensitivity = role.sensitivity?.[key];
                    return (
                      <li key={key}>
                        <code>{key}</code>
                        <span data-level={sensitivity}>
                          {sensitivity === undefined ? 'Level unavailable' : level[sensitivity]}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ),
          )}
        </details>
      ))}
    </div>
  );
}

/** Whose account this is, when asked (decision 0032). */
export function StaffName({
  userRef,
  stepUp,
}: {
  readonly userRef: string;
  readonly stepUp: () => void;
}) {
  return (
    <Reveal
      label="Show name"
      stepUp={stepUp}
      read={async () => (await call('staffName', { userRef })).fullName}
    />
  );
}

function Invite({
  roles,
  stepUp,
  refresh,
  done,
}: {
  readonly roles: readonly Role[];
  readonly stepUp: () => void;
  readonly refresh: () => void;
  readonly done: () => void;
}) {
  const [share, setShare] = useState<{ readonly link: string; readonly expiresAt: string }>();
  const [copy, setCopy] = useState<'copy' | 'ok' | 'manual'>('copy');
  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopy('ok');
    } catch {
      setCopy('manual');
    }
  }
  const invite = useForm(async (data) => {
    const result = await call('invite', {
      email: value(data, 'email'),
      roleName: value(data, 'roleName'),
    });
    const url = new URL('/invite', window.location.origin);
    url.hash = new URLSearchParams({ token: result.token }).toString();
    setShare({ link: url.href, expiresAt: result.expiresAt });
    setCopy('copy');
    refresh();
  }, stepUp);
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="invite-heading">
      <h2 id="invite-heading" className="font-semibold">
        Invite staff
      </h2>
      {invite.feedback !== undefined && <Notice error>{invite.feedback}</Notice>}
      {share !== undefined ? (
        <div className="grid gap-2">
          <Notice>
            Send this link to the invited staff member. It is shown once and expires{' '}
            {formatDateTime(share.expiresAt)}.
          </Notice>
          <Field label="Invitation link" value={share.link} readOnly />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                void copyLink(share.link);
              }}
            >
              {copy === 'ok' ? 'Copied' : 'Copy link'}
            </Button>
            {copy === 'manual' && <p role="status">Select and copy the invitation link above.</p>}
            <Button
              onClick={() => {
                done();
              }}
            >
              Done
            </Button>
          </div>
        </div>
      ) : roles.length === 0 ? (
        <p>No roles available to invite.</p>
      ) : (
        <form className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_auto]" onSubmit={invite.submit}>
          <Field
            name="email"
            label="Invitee email"
            type="email"
            autoComplete="off"
            maxLength={254}
            required
          />
          <RoleSelect roles={roles.map(({ name }) => name)} />
          <Button type="submit" disabled={invite.busy}>
            Create invitation
          </Button>
        </form>
      )}
    </section>
  );
}

function Pending({
  pending,
  canRead,
  stepUp,
}: {
  readonly pending: ReturnType<typeof usePanel<AdminOutput<'pendingInvitations'>>>;
  readonly canRead: boolean;
  readonly stepUp: () => void;
}) {
  const revoke = useForm(async (data) => {
    await call('revokeInvitation', { invitationId: value(data, 'invitationId') });
    pending.reload();
  }, stepUp);
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="pending-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pending-heading" className="font-semibold">
          Your pending invitations
        </h2>
        <Button variant="secondary" onClick={pending.reload}>
          Refresh invitations
        </Button>
      </div>
      {revoke.feedback !== undefined && <Notice error>{revoke.feedback}</Notice>}
      <PanelResult
        data={pending.result}
        retry={pending.reload}
        render={(data) =>
          data.length === 0 ? (
            <p>No pending invitations.</p>
          ) : (
            <>
              <ul className="divide-y divide-line">
                {data.map((item) => (
                  <li
                    key={item.invitationId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  >
                    <span>
                      {item.roleName} · {formatDateTime(item.expiresAt)}
                    </span>
                    {canRead && (
                      <Reveal
                        label="Show email"
                        stepUp={stepUp}
                        read={async () =>
                          (await call('invitationEmail', { invitationId: item.invitationId })).email
                        }
                      />
                    )}
                    <form onSubmit={revoke.submit}>
                      <input type="hidden" name="invitationId" value={item.invitationId} />
                      <Button type="submit" variant="danger" disabled={revoke.busy}>
                        Revoke invitation
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            </>
          )
        }
      />
    </section>
  );
}

function RoleSelect({ roles }: { readonly roles: readonly string[] }) {
  return (
    <Select label="Role" name="roleName" defaultValue="" required>
      <option value="" disabled>
        Choose a role
      </option>
      {roles.map((role) => (
        <option key={role} value={role}>
          {role}
        </option>
      ))}
    </Select>
  );
}

function Manage({
  member,
  roles,
  canAssign,
  canSuspend,
  stepUp,
  onChange,
  onClose,
}: {
  readonly member: Member;
  readonly roles: readonly Role[];
  readonly canAssign: boolean;
  readonly canSuspend: boolean;
  readonly stepUp: () => void;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const action = useForm(async (data) => {
    const userRef = member.userRef;
    const operation = value(data, 'action');
    if (operation === 'grant')
      await call('grantRole', { userRef, roleName: value(data, 'roleName') });
    if (operation === 'revoke')
      await call('revokeRole', {
        userRef,
        roleName: value(data, 'roleName'),
        reasonCode: value(data, 'reasonCode'),
      });
    if (operation === 'suspend')
      await call('suspend', { userRef, reasonCode: value(data, 'reasonCode') });
    if (operation === 'reinstate') await call('reinstate', { userRef });
    onChange();
  }, stepUp);
  const available = roles.filter(
    (role) => role.assignable && role.name !== 'SUPER_ADMIN' && !member.roles.includes(role.name),
  );
  const removable = roles.filter((role) => role.assignable && member.roles.includes(role.name));
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="manage-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 ref={heading} tabIndex={-1} id="manage-heading" className="font-semibold">
            Manage staff
          </h2>
          <p className="break-all font-mono text-xs text-muted">{member.userRef}</p>
        </div>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
      {action.feedback !== undefined && <Notice error>{action.feedback}</Notice>}
      {canAssign && member.status === 'active' && available.length > 0 && (
        <form onSubmit={action.submit} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <input type="hidden" name="action" value="grant" />
          <RoleSelect roles={available.map(({ name }) => name)} />
          <Button type="submit" disabled={action.busy}>
            Grant role
          </Button>
        </form>
      )}
      {canAssign && removable.length > 0 && (
        <form onSubmit={action.submit} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <input type="hidden" name="action" value="revoke" />
          <RoleSelect roles={removable.map(({ name }) => name)} />
          <ReasonField />
          <Button type="submit" variant="danger" disabled={action.busy}>
            Revoke role
          </Button>
        </form>
      )}
      {canSuspend && (member.status === 'active' || member.status === 'locked') && (
        <form onSubmit={action.submit} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <input type="hidden" name="action" value="suspend" />
          <ReasonField />
          <Button type="submit" variant="danger" disabled={action.busy}>
            Suspend account
          </Button>
        </form>
      )}
      {canSuspend && member.status === 'suspended' && (
        <form onSubmit={action.submit}>
          <input type="hidden" name="action" value="reinstate" />
          <Button type="submit" disabled={action.busy}>
            Reinstate account
          </Button>
        </form>
      )}
    </section>
  );
}

export function ReasonField({ required = true }: { readonly required?: boolean }) {
  return (
    <Field
      name="reasonCode"
      label="Reason code"
      pattern="[A-Z]+\.[A-Z_]+"
      hint="Use the reason code for this action."
      required={required}
    />
  );
}
