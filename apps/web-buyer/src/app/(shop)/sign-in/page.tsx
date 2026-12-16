import { BUYER_SIGN_IN_PROBLEMS, type BuyerSignInProblem } from '@kalakar/contracts/buyer';
import type { Metadata } from 'next';
import { SignInPanel } from '../../../components/sign-in-panel';

export const metadata: Metadata = { title: 'Sign in' };

/**
 * Sign In.dc.html (README §8, 13): Google only (decision 0091). Signed out, the button begins the
 * sign-in and comes back to `next`; a sign-in that failed comes back here with `problem`. Signed
 * in, the design's welcome without the buyer's name and address, which are not asked of Google.
 * The sample maker's quote is not shown (decision 0070).
 */
export default async function SignIn({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const given = await searchParams;
  const one = (key: string) => {
    const value = given[key];
    return typeof value === 'string' ? value : undefined;
  };
  const next = one('next') ?? '/';
  const problem = (BUYER_SIGN_IN_PROBLEMS as readonly string[]).includes(one('problem') ?? '')
    ? (one('problem') as BuyerSignInProblem)
    : null;
  return (
    <section
      data-screen-label="Sign in"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(24px,4vw,64px) var(--gutter) clamp(72px,9vw,128px)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'clamp(32px,6vw,96px)',
        alignItems: 'stretch',
      }}
    >
      <div
        style={{
          flex: '1 1 380px',
          minWidth: '0',
          position: 'relative',
          minHeight: 'clamp(260px,42vw,620px)',
          background: 'linear-gradient(160deg,#CDBDA6,#A99377)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          padding: 'clamp(20px,3vw,36px)',
          boxSizing: 'border-box',
        }}
      >
        <span
          style={{
            position: 'absolute',
            left: '14px',
            top: '13px',
            font: '400 10.5px/1 var(--font-code)',
            color: 'var(--ink-700)',
          }}
        >
          photo · a maker’s hands, mid-stitch
        </span>
      </div>
      <SignInPanel next={next} problem={problem} />
    </section>
  );
}
