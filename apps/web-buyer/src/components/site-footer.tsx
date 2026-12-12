import type { BuyerNav } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { Seal } from './brand';

const linkStyle = { font: '400 15px/1.3 var(--font-body)', color: 'var(--on-night)' } as const;
const headStyle = {
  font: '400 10.5px/1 var(--font-code)',
  letterSpacing: '.14em',
  textTransform: 'uppercase',
  color: 'var(--on-night-2)',
} as const;

/**
 * Site Footer.dc.html. The shop's two collection links are the newest two published; Bag and Your
 * orders wait for stage 3 (brief: the cart from stage 3); the prototype note is not shown (README §7).
 */
export function SiteFooter({ nav }: { nav: BuyerNav }) {
  return (
    <footer
      style={{
        background: 'var(--night)',
        color: 'var(--on-night)',
        fontFamily: 'var(--font-body)',
      }}
    >
      <div
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(56px,8vw,112px) var(--gutter) 28px',
          display: 'flex',
          flexDirection: 'column',
          gap: 'clamp(40px,6vw,72px)',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '32px 48px',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
          }}
        >
          <p
            style={{
              margin: '0',
              maxWidth: '780px',
              font: '500 clamp(32px,4.6vw,64px)/1.04 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.01em',
              textWrap: 'balance',
            }}
          >
            Every piece has a maker.{' '}
            <i style={{ fontWeight: '400', color: 'var(--lac-300)' }}>Every tag tells the truth.</i>
          </p>
          <Seal
            ink="#6A1525"
            ground="#F5F0E7"
            style={{
              width: 'clamp(84px,9vw,116px)',
              height: 'clamp(84px,9vw,116px)',
              flex: 'none',
            }}
          />
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))',
            gap: '36px 32px',
            paddingTop: '36px',
            borderTop: '1px solid rgba(245,240,231,.14)',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <span style={headStyle}>Shop</span>
            <Link href="/crafts" style={linkStyle} className="night-link">
              Craft atlas
            </Link>
            {nav.collections.slice(0, 2).map((c) => (
              <Link
                key={c.slug}
                href={`/collections/${c.slug}`}
                style={linkStyle}
                className="night-link"
              >
                {c.title}
              </Link>
            ))}
            <Link href="/found-a-home" style={linkStyle} className="night-link">
              Found a home
            </Link>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <span style={headStyle}>Kalakar</span>
            <Link href="/gifting" style={linkStyle} className="night-link">
              Corporate gifting
            </Link>
            <Link href="/verify" style={linkStyle} className="night-link">
              Verify a tag
            </Link>
            <Link href="/search" style={linkStyle} className="night-link">
              Search
            </Link>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <span style={headStyle}>Your Kalakar</span>
            <Link href="/sign-in" style={linkStyle} className="night-link">
              Sign in
            </Link>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <span style={headStyle}>Small print</span>
            <Link href="/privacy" style={linkStyle} className="night-link">
              Privacy notice
            </Link>
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: '12px',
            paddingTop: '22px',
            borderTop: '1px solid rgba(245,240,231,.14)',
            font: '400 12.5px/1.5 var(--font-body)',
            color: 'var(--on-night-2)',
          }}
        >
          <span>© 2026 Kalakar. Handmade in India, one piece at a time.</span>
        </div>
      </div>
    </footer>
  );
}
