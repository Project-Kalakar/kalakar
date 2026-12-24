import { Button, Field, Notice } from '@kalakar/ui';
import { Wordmark } from './shell.js';
import qr from 'qrcode-generator';
import { useState, type ReactNode } from 'react';
import { request, type Session } from './api.js';
import { useForm, value } from './forms.js';

export interface Invitation {
  readonly token: string | null;
}

function AuthLayout({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="access">
      <aside>
        <Wordmark />
        <div className="access-copy">
          <span>The staff workplace.</span>
          <p>
            Onboard artisans, record pieces, review pictures and approve each other’s sensitive
            actions. Every action is recorded in the audit trail.
          </p>
        </div>
        <small>Times in IST</small>
      </aside>
      <main>
        <div className="access-body">
          <Wordmark />
          <div className="grid gap-2">
            <span className="kicker">Kalakar admin</span>
            <h1>{title}</h1>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export function AuthenticatorCode() {
  return (
    <Field
      name="code"
      label="Authenticator code"
      placeholder="6 digits"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={6}
      required
    />
  );
}

interface SignInProps {
  readonly onSignedIn: (session: Session) => void;
  readonly onSetUp: () => void;
  readonly offline: ReactNode;
  readonly loadError: string | undefined;
  readonly notice?: string | undefined;
}

export function SignIn({ onSignedIn, onSetUp, notice, offline, loadError }: SignInProps) {
  const form = useForm(async (data) => {
    await request('signIn', {
      email: value(data, 'email'),
      password: value(data, 'password'),
      code: value(data, 'code'),
    });
    onSignedIn(await request('session', null));
  });
  return (
    <AuthLayout title="Staff sign-in">
      {loadError !== undefined && <Notice error>{loadError}</Notice>}
      {notice !== undefined && <Notice>{notice}</Notice>}
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form className="grid gap-4" onSubmit={form.submit}>
        <Field
          name="email"
          label="Staff email"
          type="email"
          autoComplete="username"
          maxLength={254}
          required
        />
        <Field
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
        />
        <AuthenticatorCode />
        <Button type="submit" disabled={form.busy}>
          Sign in
        </Button>
      </form>
      <div className="access-help">
        <button
          type="button"
          onClick={onSetUp}
          className="justify-self-start text-sm font-semibold underline underline-offset-4"
        >
          Activate a first administrator account
        </button>
        {offline}
        <p>Lost your authenticator? Ask a founder to reset it. There is no self-service reset.</p>
      </div>
    </AuthLayout>
  );
}

interface EnrolmentProps {
  readonly onDone: () => void;
  readonly onBack: () => void;
}

export function Activate({
  onDone,
  onBack,
  first,
  uri,
}: EnrolmentProps & {
  readonly first?: boolean;
  readonly uri?: string;
}) {
  const form = useForm(async (data) => {
    await request('completeEnrolment', {
      email: value(data, 'email'),
      password: value(data, 'password'),
      code: value(data, 'code'),
      ...(first === true ? { newPassword: value(data, 'newPassword') } : {}),
    });
    onDone();
  });
  return (
    <AuthLayout title="Set up your authenticator">
      {uri !== undefined && <AuthenticatorSetup uri={uri} />}
      {first === true && (
        <p className="text-sm text-muted">
          Open the setup link from the first administrator command in your authenticator, then enter
          your details here.
        </p>
      )}
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form className="grid gap-4" onSubmit={form.submit}>
        <Field name="email" label="Staff email" type="email" autoComplete="username" required />
        <Field
          name="password"
          label={first === true ? 'One-time password' : 'Password'}
          type="password"
          autoComplete="current-password"
          required
        />
        {first === true && (
          <Field
            name="newPassword"
            label="New password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
          />
        )}
        <AuthenticatorCode />
        <Button type="submit" disabled={form.busy}>
          Activate account
        </Button>
      </form>
      <Button variant="secondary" onClick={onBack}>
        Back to sign-in
      </Button>
    </AuthLayout>
  );
}

function AuthenticatorSetup({ uri }: { readonly uri: string }) {
  const generator = qr(0, 'M');
  generator.addData(uri);
  generator.make();
  const secret = new URL(uri).searchParams.get('secret');
  return (
    <div className="grid gap-2">
      <p className="text-sm">Scan this code in your authenticator app.</p>
      <img
        src={generator.createDataURL(4, 8)}
        alt="Authenticator setup QR code"
        className="size-44"
      />
      <details className="text-sm">
        <summary className="cursor-pointer">Enter the setup key manually</summary>
        <code className="mt-2 block break-all">{secret}</code>
      </details>
    </div>
  );
}

export function Enrol({
  invite,
  onDone,
  onBack,
}: EnrolmentProps & { readonly invite: Invitation }) {
  const [uri, setUri] = useState<string>();
  const form = useForm(async (data) => {
    if (invite.token === null) return;
    const enrolment = await request('acceptInvitation', {
      token: invite.token,
      fullName: value(data, 'fullName'),
      password: value(data, 'password'),
    });
    setUri(enrolment.otpauthUri);
  });
  if (uri !== undefined) return <Activate uri={uri} onDone={onDone} onBack={onBack} />;
  return (
    <AuthLayout title="Accept your staff invitation">
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      {invite.token === null ? (
        <Notice error>This invitation link is incomplete.</Notice>
      ) : (
        <form className="grid gap-4" onSubmit={form.submit}>
          <Field name="fullName" label="Full name" autoComplete="name" maxLength={256} required />
          <Field
            name="password"
            label="Choose a password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
          />
          <Button type="submit" disabled={form.busy}>
            Accept invitation
          </Button>
        </form>
      )}
      <Button variant="secondary" onClick={onBack}>
        Back to sign-in
      </Button>
    </AuthLayout>
  );
}
