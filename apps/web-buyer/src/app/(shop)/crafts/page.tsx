import type { Metadata } from 'next';
import Link from 'next/link';
import { Reveal } from '../../../components/reveal';
import { read } from '../../../lib/api';

export const metadata: Metadata = { title: 'Craft atlas' };

const WORDS = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
];

/**
 * Craft.dc.html with no craft: the atlas (README §8, 10). DM-10 holds no region yet (R-0019), so the
 * crafts are listed by name, never by village or address.
 */
export default async function Atlas() {
  const crafts = await read('crafts', {});
  const count =
    crafts.length === 0
      ? ''
      : crafts.length === 1
        ? 'One tradition. '
        : `${WORDS[crafts.length] ?? String(crafts.length)} traditions. `;
  return (
    <Reveal
      style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-body)' }}
    >
      <section
        data-screen-label="Craft atlas"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(40px,6vw,96px) var(--gutter) 0',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '880px' }}>
          <span
            style={{
              font: '500 11px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--brand)',
            }}
          >
            Craft atlas
          </span>
          <h1
            style={{
              margin: '0',
              font: '500 clamp(52px,7.4vw,116px)/.94 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.025em',
              textWrap: 'balance',
            }}
          >
            India, <i style={{ fontWeight: '400' }}>by hand.</i>
          </h1>
          <p
            style={{
              margin: '0',
              maxWidth: '600px',
              font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            {count}Every craft has a home, and every maker’s home stays private.
          </p>
        </div>
      </section>
      <section
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(32px,4vw,52px) var(--gutter) clamp(80px,10vw,144px)',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(220px,22vw,300px),1fr))',
            gap: 'clamp(24px,2.6vw,36px)',
            paddingTop: 'clamp(36px,4.4vw,64px)',
            borderTop: '1px solid var(--line)',
          }}
        >
          {crafts.map((c, i) => (
            <Link
              key={c.slug}
              data-reveal=""
              data-delay={i % 4}
              href={`/crafts/${c.slug}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                color: 'var(--text)',
              }}
            >
              <div
                style={{
                  position: 'relative',
                  aspectRatio: '4/3',
                  overflow: 'hidden',
                  background: 'var(--sunken)',
                }}
              >
                <div
                  className="atlas-zoom"
                  style={{
                    position: 'absolute',
                    inset: '0',
                    background: 'var(--sunken)',
                    transition: 'transform 1.4s var(--ease-out)',
                  }}
                />
                <span
                  style={{
                    position: 'absolute',
                    left: '12px',
                    bottom: '11px',
                    font: '400 10px/1 var(--font-code)',
                    color: 'var(--text-3)',
                    pointerEvents: 'none',
                  }}
                >
                  {c.pieces === 1 ? '1 piece' : `${String(c.pieces)} pieces`}
                </span>
              </div>
              <span
                style={{
                  font: '500 24px/1.15 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                {c.name}
              </span>
              {c.summary !== null && (
                <span
                  style={{
                    font: '400 14.5px/1.55 var(--font-body)',
                    color: 'var(--text-2)',
                    textWrap: 'pretty',
                  }}
                >
                  {c.summary}
                </span>
              )}
              <span style={{ font: '500 13px/1 var(--font-body)', color: 'var(--trust)' }}>
                Explore the craft →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </Reveal>
  );
}
