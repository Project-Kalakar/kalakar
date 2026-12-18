import type { OpsOutput } from '@kalakar/contracts/ops';
import { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import { call, expired, onSessionOver, problemOf, restoreSession, type Session } from './api.js';
import { short } from './kh.js';
import { Notice } from './parts.js';
import { SignIn, Trouble } from './pages/access.js';
import { Batch, Batches } from './pages/batches.js';
import { Bins } from './pages/bins.js';
import { Dispatch } from './pages/dispatch.js';
import { Exceptions } from './pages/exceptions.js';
import { Intake } from './pages/intake.js';
import { Packing } from './pages/packing.js';
import { PieceAtHub } from './pages/piece.js';
import { Qc } from './pages/qc.js';
import { Returns } from './pages/returns.js';
import { Shipments } from './pages/shipments.js';
import { Supplies } from './pages/supplies.js';
import { Today } from './pages/today.js';
import { go, useLocation } from './router.js';
import { Shell } from './shell.js';

// The hub console (tasks 2.17 to 2.21): one page per address, inside the shell once signed in.
type Hub = OpsOutput<'hubs'>[number];

function page(path: string): { readonly active: string; readonly body: ReactNode } | null {
  const batch = /^\/batches\/(batch_[0-9A-Z]{26})$/.exec(path);
  if (batch?.[1] !== undefined) return { active: 'batches', body: <Batch batch={batch[1]} /> };
  const piece = /^\/pieces\/(piece_[0-9A-Z]{26})$/.exec(path);
  if (piece?.[1] !== undefined) return { active: '', body: <PieceAtHub piece={piece[1]} /> };
  switch (path) {
    case '/':
      return { active: 'today', body: <Today /> };
    case '/intake':
      return { active: 'intake', body: <Intake /> };
    case '/qc':
      return { active: 'qc', body: <Qc /> };
    case '/packing':
      return { active: 'pack', body: <Packing /> };
    case '/dispatch':
      return { active: 'dispatch', body: <Dispatch /> };
    case '/batches':
      return { active: 'batches', body: <Batches /> };
    case '/bins':
      return { active: 'bins', body: <Bins /> };
    case '/supplies':
      return { active: 'supplies', body: <Supplies /> };
    case '/shipments':
      return { active: 'shipments', body: <Shipments /> };
    case '/exceptions':
      return { active: 'exceptions', body: <Exceptions /> };
    case '/returns':
      return { active: 'returns', body: <Returns /> };
    default:
      return null;
  }
}

/**
 * A fault of ours on a page: the error page (Hub Access, view=error). Nothing reached the server, so
 * there is no reference of its to quote, and none is made up.
 */
class Guard extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? <Trouble kind="error" refNo="" /> : this.props.children;
  }
}

type Boot =
  | { readonly kind: 'starting' }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'no_hub'; readonly code: string; readonly refNo: string }
  | { readonly kind: 'ready'; readonly session: Session; readonly hub: Hub };

export function App() {
  const at = useLocation();
  const [boot, setBoot] = useState<Boot>({ kind: 'starting' });
  const start = useCallback(() => {
    restoreSession()
      .then(async (session) => {
        const hubs = await call('hubs', null);
        const hub = hubs.find(({ active }) => active) ?? hubs[0];
        setBoot(
          hub === undefined
            ? { kind: 'no_hub', code: 'HUB.NO_HUB', refNo: '' }
            : { kind: 'ready', session, hub },
        );
      })
      .catch((error: unknown) => {
        if (expired(error)) {
          setBoot({ kind: 'signed_out' });
          return;
        }
        const said = problemOf(error);
        setBoot({ kind: 'no_hub', code: said.code, refNo: short(said.ref) });
      });
  }, []);
  useEffect(() => {
    onSessionOver(() => {
      setBoot({ kind: 'signed_out' });
      go('/sign-in?notice=ended', true);
    });
    start();
  }, [start]);
  if (at.pathname === '/sign-in' || boot.kind === 'signed_out') {
    return (
      <SignIn
        notice={at.searchParams.get('notice') ?? ''}
        onSignedIn={() => {
          go('/', true);
          start();
        }}
      />
    );
  }
  if (boot.kind === 'starting') return null;
  if (boot.kind === 'no_hub') {
    return (
      <div style={{ padding: 'var(--pad)' }}>
        <Notice
          tone="error"
          title={
            boot.code === 'HUB.NO_HUB'
              ? 'No hub is set up here.'
              : 'The console could not reach the hub’s server.'
          }
          code={boot.code}
          refNo={boot.refNo}
          action="Try again"
          onAction={start}
        />
      </div>
    );
  }
  const shown = page(at.pathname);
  return (
    <Shell session={boot.session} hub={boot.hub} active={shown?.active ?? ''}>
      <Guard key={at.pathname}>
        {shown?.body ?? <Trouble kind="notfound" address={at.pathname} refNo="" />}
      </Guard>
    </Shell>
  );
}
