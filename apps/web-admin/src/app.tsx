import { Button, Notice } from '@kalakar/ui';
import { useEffect, useState } from 'react';
import {
  call,
  errorMessage,
  expired,
  onSessionOver,
  RequestError,
  restoreSession,
  type Session,
} from './api.js';
import { Activate, AuthenticatorCode, Enrol, SignIn, type Invitation } from './auth.js';
import { useForm, value } from './forms.js';
import { StaffScreen } from './staff.js';
import { ApprovalsScreen } from './approvals.js';
import { ArtisansScreen } from './artisans.js';
import { AuditScreen } from './audit.js';
import { FieldOffline, storedKit } from './field.js';
import { InboxScreen } from './inbox.js';
import { InvoicesScreen } from './invoices.js';
import { MediaScreen } from './media.js';
import { PiecesScreen } from './pieces.js';
import { MonitoringScreen } from './monitoring.js';
import { PayoutsScreen } from './payouts.js';
import { PricingScreen } from './pricing.js';
import { StandardsScreen } from './standards.js';
import { ProvenanceScreen } from './provenance.js';
import { CatalogueScreen } from './catalogue.js';
import { RightsScreen } from './rights.js';
import { ReturnsScreen } from './returns.js';

export function App({ invitation }: { readonly invitation: Invitation | null }) {
  const [screen, setScreen] = useState(invitation === null ? 'loading' : 'invite');
  const [session, setSession] = useState<Session>();
  const [loadError, setLoadError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    onSessionOver(() => {
      setSession(undefined);
      setNotice('Your session has ended. Sign in again.');
      signIn();
    });
  }, []);
  useEffect(() => {
    if (invitation !== null) return;
    let gone = false;
    void restoreSession()
      .then((current) => {
        if (!gone) setSession(current);
      })
      .catch((error: unknown) => {
        if (gone) return;
        // No signal, and the phone is ready for it: straight to capturing (task 1.76).
        if (!(error instanceof RequestError) && storedKit() !== null) {
          setScreen('field');
          return;
        }
        if (!expired(error)) setLoadError(errorMessage(error));
        setScreen('sign-in');
      })
      .then(() => {
        if (!gone) setScreen((current) => (current === 'loading' ? 'sign-in' : current));
      });
    return () => {
      gone = true;
    };
  }, [invitation]);

  function signIn() {
    window.history.replaceState(null, '', '/');
    setScreen('sign-in');
  }
  function finishEnrolment() {
    setNotice('Account activated. Use the next code from your authenticator to sign in.');
    signIn();
  }
  if (session !== undefined) {
    return (
      <Console
        session={session}
        onSession={setSession}
        onSignedOut={() => {
          setSession(undefined);
          setNotice(undefined);
          signIn();
        }}
      />
    );
  }
  if (screen === 'loading')
    return (
      <main className="p-6" aria-busy="true">
        Opening console…
      </main>
    );
  if (screen === 'invite' && invitation !== null) {
    return <Enrol invite={invitation} onDone={finishEnrolment} onBack={signIn} />;
  }
  if (screen === 'first-admin') return <Activate first onDone={finishEnrolment} onBack={signIn} />;
  if (screen === 'field') return <FieldOffline onBack={signIn} />;
  return (
    <>
      {loadError !== undefined && (
        <div className="mx-auto max-w-md px-5 pt-5">
          <Notice error>{loadError}</Notice>
        </div>
      )}
      <SignIn
        notice={notice}
        onSignedIn={(current) => {
          setLoadError(undefined);
          setNotice(undefined);
          setSession(current);
        }}
        onSetUp={() => {
          setScreen('first-admin');
        }}
      />
      {storedKit() !== null && (
        <div className="mx-auto max-w-md px-5 pb-5">
          <Button
            variant="secondary"
            onClick={() => {
              setScreen('field');
            }}
          >
            Capture applicants with no signal
          </Button>
        </div>
      )}
    </>
  );
}

function Console({
  session,
  onSession,
  onSignedOut,
}: {
  readonly session: Session;
  readonly onSession: (session: Session) => void;
  readonly onSignedOut: () => void;
}) {
  const [verification, setVerification] = useState(false);
  const [area, setArea] = useState('home');
  const [now, setNow] = useState(Date.now);
  const [logoutError, setLogoutError] = useState<string>();
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const elevated =
    session.elevatedUntil !== null && Date.parse(session.elevatedUntil) > now
      ? session.elevatedUntil
      : null;

  function signOut() {
    setSigningOut(true);
    setLogoutError(undefined);
    void call('signOut', null)
      .then(onSignedOut)
      .catch((error: unknown) => {
        if (expired(error)) onSignedOut();
        else setLogoutError(errorMessage(error));
      })
      .finally(() => {
        setSigningOut(false);
      });
  }

  const stepUp = () => {
    setVerification(true);
  };
  const sections = [
    {
      key: 'home',
      label: 'Overview',
      allowed: true,
      content: (
        <section aria-labelledby="admin-title">
          <h1 id="admin-title" className="text-2xl font-semibold">
            Admin console
          </h1>
          <p className="mt-2 break-all font-mono text-xs text-[#57665d]">{session.userRef}</p>
        </section>
      ),
    },
    {
      key: 'monitoring',
      label: 'Monitoring',
      allowed: [
        'system.audit.view',
        'order.view',
        'payout.view',
        'artisan.view',
        'corporate.lead.manage',
      ].every((permission) => session.permissions.includes(permission)),
      content: <MonitoringScreen />,
    },
    {
      key: 'messages',
      label: 'Messages',
      allowed: true,
      content: <InboxScreen />,
    },
    {
      key: 'staff',
      label: 'Staff and roles',
      allowed: session.permissions.includes('system.role.view'),
      content: <StaffScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'audit',
      label: 'Audit trail',
      allowed: session.permissions.includes('system.audit.view'),
      content: <AuditScreen />,
    },
    {
      key: 'approvals',
      label: 'Approvals',
      allowed: session.mayApprove,
      content: <ApprovalsScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'artisans',
      label: 'Artisans',
      allowed: session.permissions.includes('artisan.view'),
      content: <ArtisansScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'pieces',
      label: 'Pieces',
      allowed: session.permissions.includes('piece.view'),
      content: <PiecesScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'hub',
      label: 'Hub standards',
      allowed: session.permissions.includes('hub.view'),
      content: <StandardsScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'pricing',
      label: 'Pricing',
      allowed: session.permissions.includes('piece.view'),
      content: <PricingScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'payouts',
      label: 'Payouts',
      allowed: session.permissions.includes('payout.view'),
      content: <PayoutsScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'returns',
      label: 'Returns',
      allowed: session.permissions.includes('order.view'),
      content: <ReturnsScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'invoices',
      label: 'Invoices',
      allowed: session.permissions.includes('order.invoice.view'),
      content: <InvoicesScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'provenance',
      label: 'Provenance',
      allowed: session.permissions.includes('provenance.view'),
      content: <ProvenanceScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'catalogue',
      label: 'Catalogue',
      allowed: session.permissions.includes('catalogue.view'),
      content: <CatalogueScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'media',
      label: 'Pictures',
      allowed: ['media.upload', 'media.review', 'media.withdraw', 'media.intake.approve'].some(
        (permission) => session.permissions.includes(permission),
      ),
      content: <MediaScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'rights',
      label: 'Rights requests',
      allowed: session.permissions.includes('privacy.rights.lodge'),
      content: <RightsScreen session={session} stepUp={stepUp} />,
    },
  ] as const;
  const current =
    sections.find((section) => section.key === area && section.allowed) ?? sections[0];

  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dce1d8] bg-white px-5 py-3 sm:px-9">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-8 place-items-center rounded-md bg-[#263e33] font-serif text-xl text-white"
          >
            K
          </span>
          <span className="font-serif text-xl font-semibold">Kalakar</span>
          <span className="border-l border-[#dce1d8] pl-3 text-sm">Admin</span>
          {session.isSynthetic && (
            <span className="rounded border border-[#dce1d8] bg-[#f4f6f2] px-2 py-0.5 text-xs">
              Synthetic session
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setVerification((current) => !current);
            }}
          >
            Verify identity
          </Button>
          <Button variant="secondary" onClick={signOut} disabled={signingOut}>
            Sign out
          </Button>
        </div>
      </header>
      <main className="mx-auto grid max-w-7xl gap-5 px-5 py-7 sm:px-9">
        <nav className="flex flex-wrap gap-2" aria-label="Admin sections">
          {sections
            .filter((section) => section.allowed)
            .map((section) => (
              <Button
                key={section.key}
                variant={current.key === section.key ? 'primary' : 'secondary'}
                aria-current={current.key === section.key ? 'page' : undefined}
                onClick={() => {
                  setArea(section.key);
                }}
              >
                {section.label}
              </Button>
            ))}
        </nav>
        {logoutError !== undefined && <Notice error>{logoutError}</Notice>}
        {elevated !== null && (
          <Notice>
            Identity verified until{' '}
            {new Date(elevated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
          </Notice>
        )}
        {verification && (
          <StepUp
            onDone={(until) => {
              onSession({ ...session, elevatedUntil: until });
              setNow(Date.now());
              setVerification(false);
            }}
            onCancel={() => {
              setVerification(false);
            }}
          />
        )}
        {current.content}
      </main>
    </div>
  );
}

function StepUp({
  onDone,
  onCancel,
}: {
  readonly onDone: (until: string) => void;
  readonly onCancel: () => void;
}) {
  const form = useForm(async (data) => {
    const result = await call('stepUp', { code: value(data, 'code') });
    onDone(result.elevatedUntil);
  });
  return (
    <section className="auth-panel grid max-w-md gap-3 p-5" aria-labelledby="verify-heading">
      <h2 id="verify-heading" className="font-semibold">
        Verify with your authenticator
      </h2>
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form onSubmit={form.submit} className="grid gap-4">
        <AuthenticatorCode />
        <div className="flex gap-2">
          <Button type="submit" disabled={form.busy}>
            Verify
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
