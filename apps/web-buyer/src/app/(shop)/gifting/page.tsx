import type { Metadata } from 'next';
import Link from 'next/link';
import { Seal } from '../../../components/brand';
import { GiftingForm } from '../../../components/gifting-form';
import { Reveal } from '../../../components/reveal';
import { read } from '../../../lib/api';
import { rupees } from '../../../lib/format';

export const metadata: Metadata = { title: 'Corporate gifting' };

const pad = (i: number) => String(i + 1).padStart(2, '0');
// The founder's corporate offer (decision 0079; Startup Plan v2.0, "Channel 2: Corporate gifting"):
// three tiers for each gift, tax included, from 25 gifts. The other words are the designer's.
const TIERS = [800, 1500, 3000].map(rupees);
const TIERS_SAID = `${TIERS.slice(0, -1).join(', ')} and ${TIERS.at(-1) ?? ''}`;
const FEWEST_GIFTS = 25;
const OFFERS = [
  [
    'One of one, for everyone',
    'Every recipient gets a different piece, so no two people on your list open the same gift.',
  ],
  [
    'Sealed and storied',
    'Each box is sealed with lac and carries a story card and a tag that anyone can verify.',
  ],
  [
    'Chosen for your budget',
    `Three tiers, near ${TIERS_SAID} per gift, tax included. Tell us yours and we shortlist pieces that fit it.`,
  ],
  [
    'One enquiry, one invoice',
    'One person at Kalakar looks after your order, from the first shortlist to the last delivery.',
  ],
] as const;
const STEPS = [
  ['Tell us', 'Who it’s for, how many, and by when. The form below takes two minutes.'],
  ['We shortlist', 'We send a shortlist of one-of-one pieces that fit your budget and occasion.'],
  ['You choose', 'Pick the pieces, or let us match each one to a recipient.'],
  [
    'We seal and send',
    'Every piece is checked, sealed with lac and sent with its story card and tag.',
  ],
] as const;

/** Gifting.dc.html (README §8, 12). Synthetic enquiries only (0114). */
export default async function Gifting() {
  const [nav, mode] = await Promise.all([read('nav', {}), read('giftingMode', {})]);
  const [collection] = nav.collections;
  return (
    <Reveal
      style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-body)' }}
    >
      <section
        data-screen-label="Corporate gifting"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(32px,5vw,80px) var(--gutter) clamp(64px,8vw,120px)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(36px,6vw,96px)',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            flex: '1.1 1 460px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '24px',
          }}
        >
          <span
            style={{
              font: '500 11px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--brand)',
            }}
          >
            Corporate gifting
          </span>
          <h1
            style={{
              margin: '0',
              font: '500 clamp(52px,7vw,112px)/.95 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.025em',
              textWrap: 'balance',
            }}
          >
            Gifts no one else <i style={{ fontWeight: '400' }}>can give.</i>
          </h1>
          <p
            style={{
              margin: '0',
              maxWidth: '520px',
              font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            For clients, teams and milestones. Every person on your list receives a different
            handmade piece, with its own maker, a sealed box and a tag they can check.
          </p>
          <div
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '14px 28px' }}
          >
            <a
              href="#enquiry"
              className="ink-button"
              style={{
                minHeight: '52px',
                display: 'flex',
                alignItems: 'center',
                padding: '0 26px',
                background: 'var(--text)',
                color: 'var(--bg)',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
              }}
            >
              Start an enquiry
            </a>
            {collection !== undefined && (
              <Link
                href={`/collections/${collection.slug}`}
                style={{
                  whiteSpace: 'nowrap',
                  paddingBottom: '4px',
                  borderBottom: '1px solid currentColor',
                  font: '500 14px/1 var(--font-body)',
                }}
              >
                See {collection.title.toLowerCase()} →
              </Link>
            )}
          </div>
        </div>
        <div
          data-reveal=""
          style={{
            flex: '1 1 380px',
            maxWidth: '620px',
            minWidth: '0',
            position: 'relative',
            aspectRatio: '1/1',
            background: 'linear-gradient(160deg,#E9DFCF,#D8C9B1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              width: '56%',
              aspectRatio: '4/3',
              background: 'var(--surface)',
              boxShadow: 'var(--shadow-lift)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Seal ink="#6A1525" ground="#F5F0E7" style={{ width: '96px', height: '96px' }} />
          </div>
          <span
            style={{
              position: 'absolute',
              left: '14px',
              bottom: '13px',
              font: '400 10.5px/1 var(--font-code)',
              color: 'var(--ink-500)',
            }}
          >
            photo · a gift box, sealed with lac
          </span>
        </div>
      </section>

      <section style={{ borderTop: '1px solid var(--line)' }}>
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(56px,7vw,104px) var(--gutter)',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))',
            gap: 'clamp(32px,4vw,56px)',
          }}
        >
          {OFFERS.map(([t, d], i) => (
            <div
              key={t}
              data-reveal=""
              data-delay={i}
              style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <span
                style={{
                  font: '400 italic 44px/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                  color: 'var(--brand)',
                }}
              >
                {pad(i)}
              </span>
              <span
                style={{
                  font: '500 24px/1.15 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                {t}
              </span>
              <span
                style={{
                  font: '400 15.5px/1.6 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                {d}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section style={{ background: 'var(--night)', color: 'var(--on-night)' }}>
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,120px) var(--gutter)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'clamp(36px,4vw,56px)',
          }}
        >
          <div
            data-reveal=""
            style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '680px' }}
          >
            <span
              style={{
                font: '400 11px/1 var(--font-code)',
                letterSpacing: '.14em',
                textTransform: 'uppercase',
                color: 'var(--on-night-2)',
              }}
            >
              How it works
            </span>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(36px,4.4vw,60px)/1.02 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.015em',
                textWrap: 'balance',
              }}
            >
              Four steps, <i style={{ fontWeight: '400' }}>one person</i> to talk to.
            </h2>
          </div>
          <ol
            style={{
              margin: '0',
              padding: '0',
              listStyle: 'none',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))',
              gap: '28px',
            }}
          >
            {STEPS.map(([t, d], i) => (
              <li
                key={t}
                data-reveal=""
                data-delay={i}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                  paddingTop: '20px',
                  borderTop: '1px solid rgba(245,240,231,.22)',
                }}
              >
                <span
                  style={{
                    font: '400 12px/1 var(--font-code)',
                    letterSpacing: '.1em',
                    color: 'var(--on-night-2)',
                  }}
                >
                  {pad(i)}
                </span>
                <span
                  style={{
                    font: '500 24px/1.15 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                  }}
                >
                  {t}
                </span>
                <span
                  style={{
                    font: '400 15px/1.6 var(--font-body)',
                    color: 'var(--on-night-2)',
                    textWrap: 'pretty',
                  }}
                >
                  {d}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section
        id="enquiry"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(64px,8vw,120px) var(--gutter) clamp(80px,10vw,144px)',
          scrollMarginTop: '80px',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(36px,6vw,96px)',
          alignItems: 'flex-start',
        }}
      >
        <div
          style={{
            flex: '1 1 300px',
            maxWidth: '400px',
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
          }}
        >
          <span
            style={{
              font: '500 11px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--brand)',
            }}
          >
            Enquiry
          </span>
          <h2
            style={{
              margin: '0',
              font: '500 clamp(36px,4.2vw,58px)/1.02 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.015em',
              textWrap: 'balance',
            }}
          >
            Tell us about <i style={{ fontWeight: '400' }}>your list.</i>
          </h2>
          <p
            style={{
              margin: '0',
              font: '400 16px/1.65 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            A few details are enough to start. We reply by email with a first shortlist of pieces
            for your budget.
          </p>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              paddingTop: '16px',
              borderTop: '1px solid var(--line)',
              font: '400 14px/1.5 var(--font-body)',
              color: 'var(--text-2)',
            }}
          >
            <span>Three tiers: near {TIERS_SAID} per gift, tax included</span>
            <span>From {FEWEST_GIFTS} gifts</span>
            <span>Every gift different, every one verifiable</span>
          </div>
        </div>
        <div style={{ flex: '1.6 1 480px', minWidth: '0' }}>
          {mode.sample ? <GiftingForm /> : <p>Online enquiries are not open yet.</p>}
        </div>
      </section>
    </Reveal>
  );
}
