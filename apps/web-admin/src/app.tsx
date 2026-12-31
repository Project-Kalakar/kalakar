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
import { Overview } from './overview.js';
import { Modal, Shell } from './shell.js';
import { StaffScreen } from './staff.js';
import { ApprovalsScreen } from './approvals.js';
import { ArtisansScreen } from './artisans.js';
import { AuditScreen } from './audit.js';
import { FieldOffline, storedKit } from './field.js';
import { DeliveryScreen } from './delivery.js';
import { InboxScreen } from './inbox.js';
import { InvoicesScreen } from './invoices.js';
import { MediaScreen } from './media.js';
import { PiecesScreen } from './pieces.js';
import { SettingsScreen } from './switches.js';
import { MonitoringScreen } from './monitoring.js';
import { PayoutsScreen } from './payouts.js';
import { PricingScreen } from './pricing.js';
import { StandardsScreen } from './standards.js';
import { GiScreen, ProvenanceScreen } from './provenance.js';
import { CatalogueScreen } from './catalogue.js';
import { RightsScreen } from './rights.js';
import { OrdersScreen } from './orders.js';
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
        // With no signal show capture, or explain why preparation is needed (task 1.76).
        if (!(error instanceof RequestError) && (!navigator.onLine || storedKit() !== null)) {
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
    <SignIn
      loadError={loadError}
      offline={
        storedKit() === null ? null : (
          <Button
            variant="secondary"
            onClick={() => {
              setScreen('field');
            }}
          >
            Capture applicants with no signal
          </Button>
        )
      }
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
      content: <Overview session={session} open={setArea} now={now} />,
    },
    {
      key: 'switches',
      label: 'Settings and switches',
      allowed: session.permissions.includes('system.audit.view'),
      content: (
        <SettingsScreen
          session={session}
          verified={(until) => {
            onSession({ ...session, elevatedUntil: until });
          }}
        />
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
      key: 'delivery',
      label: 'Templates and delivery',
      allowed:
        session.permissions.includes('notification.template.approve') ||
        session.permissions.includes('notification.rules.approve'),
      content: <DeliveryScreen session={session} stepUp={stepUp} now={now} />,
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
      content: <ApprovalsScreen now={now} session={session} stepUp={stepUp} />,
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
      content: <StandardsScreen now={now} session={session} stepUp={stepUp} />,
    },
    {
      key: 'pricing',
      label: 'Pricing',
      allowed: session.permissions.includes('piece.view'),
      content: <PricingScreen session={session} stepUp={stepUp} now={now} />,
    },
    {
      key: 'payouts',
      label: 'Payouts',
      allowed: session.permissions.includes('payout.view'),
      content: <PayoutsScreen session={session} stepUp={stepUp} />,
    },
    {
      key: 'orders',
      label: 'Orders',
      allowed: session.permissions.includes('order.view'),
      content: (
        <OrdersScreen
          session={session}
          returns={() => {
            setArea('returns');
            requestAnimationFrame(() => {
              document.getElementById('returns-heading')?.focus();
            });
          }}
        />
      ),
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
      key: 'gi',
      label: 'GI registrations',
      allowed: session.permissions.includes('provenance.view'),
      content: <GiScreen now={now} session={session} stepUp={stepUp} />,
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
      content: <MediaScreen now={now} session={session} stepUp={stepUp} />,
    },
    {
      key: 'rights',
      label: 'Rights requests',
      allowed: session.permissions.includes('privacy.rights.lodge'),
      content: <RightsScreen now={now} session={session} stepUp={stepUp} />,
    },
  ] as const;
  const current =
    sections.find((section) => section.key === area && section.allowed) ?? sections[0];

  return (
    <Shell
      sections={sections.filter((section) => section.allowed)}
      active={current.key}
      session={session}
      elevated={elevated}
      onOpen={setArea}
      onVerify={stepUp}
      onSignOut={signOut}
      signingOut={signingOut}
    >
      {logoutError !== undefined && <Notice error>{logoutError}</Notice>}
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
    </Shell>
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
    <Modal label="Verify identity" onClose={onCancel} busy={form.busy} className="verification">
      <span className="kicker">Step-up</span>
      <h2 id="verify-heading" className="font-semibold">
        Verify with your authenticator
      </h2>
      <p>Enter a fresh code to verify your identity. Then retry the action.</p>
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form onSubmit={form.submit} className="grid gap-4">
        <AuthenticatorCode />
        <div className="flex gap-2">
          <Button type="submit" disabled={form.busy}>
            Verify
          </Button>
          <Button variant="secondary" disabled={form.busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
