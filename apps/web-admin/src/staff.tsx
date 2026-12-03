import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useState } from 'react';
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

export function StaffScreen({ session, stepUp }: StaffProps) {
  const staff = usePanel(loadStaff);
  const roles = usePanel(loadRoles);
  const [tab, setTab] = useState<'staff' | 'roles'>('staff');
  const [selected, setSelected] = useState<string>();
  const canAssign = session.permissions.includes('system.role.assign');
  const canSuspend = session.permissions.includes('system.user.suspend');
  const canInvite = session.permissions.includes('system.user.invite');
  const canRead = session.permissions.includes('privacy.token.detokenize');
  return (
    <section className="grid gap-5" aria-labelledby="staff-heading">
      <h1 id="staff-heading" className="text-2xl font-semibold">
        Staff and roles
      </h1>
      <div className="flex gap-2" aria-label="Staff and roles views">
        <Button
          variant={tab === 'staff' ? 'primary' : 'secondary'}
          aria-pressed={tab === 'staff'}
          onClick={() => {
            setTab('staff');
          }}
        >
          Staff
        </Button>
        <Button
          variant={tab === 'roles' ? 'primary' : 'secondary'}
          aria-pressed={tab === 'roles'}
          onClick={() => {
            setTab('roles');
          }}
        >
          Roles
        </Button>
      </div>
      {tab === 'roles' ? (
        <PanelResult
          data={roles.result}
          retry={roles.reload}
          render={(data) => <Roles roles={data} />}
        />
      ) : (
        <>
          {canInvite && (
            <PanelResult
              data={roles.result}
              retry={roles.reload}
              render={(data) => (
                <Invitations
                  roles={data.filter((role) => role.invitable)}
                  canRead={canRead}
                  stepUp={stepUp}
                />
              )}
            />
          )}
          <PanelResult
            data={staff.result}
            retry={staff.reload}
            render={(people) => {
              const member = people.find((person) => person.userRef === selected);
              return (
                <>
                  <div className="auth-panel overflow-x-auto">
                    <table
                      aria-label="Staff accounts"
                      className="w-full border-collapse text-left text-sm"
                    >
                      <thead>
                        <tr>
                          <th scope="col">Account ID</th>
                          <th scope="col">Roles</th>
                          <th scope="col">State</th>
                          {(canAssign || canSuspend) && <th scope="col">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {people.map((person) => (
                          <tr key={person.userRef}>
                            <td>
                              <p className="font-mono text-xs">{person.userRef}</p>
                              {canRead && <StaffName userRef={person.userRef} stepUp={stepUp} />}
                            </td>
                            <td>{person.roles.join(', ') || '—'}</td>
                            <td className="capitalize">{labelOf(person.status)}</td>
                            {(canAssign || canSuspend) && (
                              <td>
                                {person.userRef !== session.userRef && (
                                  <Button
                                    variant="secondary"
                                    onClick={() => {
                                      setSelected(person.userRef);
                                    }}
                                  >
                                    Manage
                                  </Button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {member !== undefined && (
                    <Manage
                      key={member.userRef + ':' + member.status + ':' + member.roles.join(',')}
                      member={member}
                      roles={roles.result.kind === 'ready' ? roles.result.data : []}
                      canAssign={canAssign}
                      canSuspend={canSuspend}
                      stepUp={stepUp}
                      onChange={staff.reload}
                      onClose={() => {
                        setSelected(undefined);
                      }}
                    />
                  )}
                </>
              );
            }}
          />
        </>
      )}
    </section>
  );
}

function Roles({ roles }: { readonly roles: readonly Role[] }) {
  return (
    <div className="auth-panel divide-y divide-[#e1e7df]">
      {roles.map((role) => (
        <details key={role.name} className="px-5 py-4">
          <summary className="cursor-pointer font-semibold">{role.name}</summary>
          <p className="my-3 text-sm text-[#57665d]">{role.description}</p>
          <ul className="grid gap-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {role.permissions.map((permission) => (
              <li key={permission} className="break-all font-mono">
                {permission}
              </li>
            ))}
          </ul>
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

function Invitations({
  roles,
  canRead,
  stepUp,
}: {
  readonly roles: readonly Role[];
  readonly canRead: boolean;
  readonly stepUp: () => void;
}) {
  const pending = usePanel(loadInvitations);
  const [share, setShare] = useState<{ readonly link: string; readonly expiresAt: string }>();
  const [copied, setCopied] = useState(false);
  const invite = useForm(async (data) => {
    const result = await call('invite', {
      email: value(data, 'email'),
      roleName: value(data, 'roleName'),
    });
    const url = new URL('/invite', window.location.origin);
    url.hash = new URLSearchParams({ token: result.token }).toString();
    setShare({ link: url.href, expiresAt: result.expiresAt });
    setCopied(false);
    pending.reload();
  });
  const revoke = useForm(async (data) => {
    await call('revokeInvitation', { invitationId: value(data, 'invitationId') });
    pending.reload();
  });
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
                void navigator.clipboard.writeText(share.link).then(
                  () => {
                    setCopied(true);
                  },
                  () => {
                    setCopied(false);
                  },
                );
              }}
            >
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <Button
              onClick={() => {
                setShare(undefined);
              }}
            >
              Done
            </Button>
          </div>
        </div>
      ) : (
        roles.length > 0 && (
          <form
            className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_auto]"
            onSubmit={invite.submit}
          >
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
        )
      )}
      {revoke.feedback !== undefined && <Notice error>{revoke.feedback}</Notice>}
      <PanelResult
        data={pending.result}
        retry={pending.reload}
        render={(data) =>
          data.length > 0 && (
            <>
              <h3 className="text-sm font-semibold">Your pending invitations</h3>
              <ul className="divide-y divide-[#e1e7df]">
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
          <h2 id="manage-heading" className="font-semibold">
            Manage staff
          </h2>
          <p className="break-all font-mono text-xs text-[#57665d]">{member.userRef}</p>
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
