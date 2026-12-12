import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy notice' };

// Placeholder text from the design (Info.dc.html), until the lawyer writes the notice (1.58).
const SECTIONS: readonly (readonly [string, string, string])[] = [
  [
    'who',
    'Who we are',
    'Placeholder. Kalakar sells handmade pieces from India’s craft traditions. This notice will explain what personal data the buyer site handles, why, and what you can ask us to do with it.',
  ],
  [
    'collect',
    'What we collect from you',
    'Placeholder. When you sign in with Google we receive your name and email address. When you order, we keep your delivery address and phone number. Payments go through Razorpay; we never see your card or bank details.',
  ],
  [
    'makers',
    'What we show about makers',
    'Placeholder. A maker appears only through what they have agreed to make public: a display name, their village, their story and a portrait. We never publish a maker’s phone number or exact location. A maker can withdraw that consent at any time, and their details then disappear from every page.',
  ],
  [
    'gifting',
    'Gifting enquiries',
    'Placeholder. Names, emails and phone numbers sent through the corporate gifting form are used only to reply to that enquiry.',
  ],
  [
    'keep',
    'How long we keep it',
    'Placeholder. The final notice will set out how long each kind of data is kept, and why.',
  ],
  [
    'rights',
    'Your choices',
    'Placeholder. How to see, correct or delete your data, and how to reach us about it, will be set out here in the lawyer’s wording.',
  ],
];

/** Info.dc.html?page=privacy. */
export default function Privacy() {
  const sections = SECTIONS.map(([id, h, p], i) => ({
    id,
    h,
    p,
    n: String(i + 1).padStart(2, '0'),
  }));
  return (
    <section
      data-screen-label="Privacy notice"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(40px,6vw,96px) var(--gutter) clamp(80px,10vw,144px)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'clamp(32px,6vw,96px)',
        alignItems: 'flex-start',
      }}
    >
      <aside
        style={{
          flex: '1 1 240px',
          maxWidth: '320px',
          position: 'sticky',
          top: '104px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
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
          Small print
        </span>
        <h1
          style={{
            margin: '0',
            font: '500 clamp(40px,4.6vw,64px)/1 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.02em',
          }}
        >
          Privacy notice
        </h1>
        <span
          style={{
            font: '400 12px/1.5 var(--font-code)',
            letterSpacing: '.04em',
            color: 'var(--text-3)',
          }}
        >
          Placeholder · 10 Dec 2026
        </span>
        <nav
          aria-label="Sections"
          style={{
            display: 'flex',
            flexDirection: 'column',
            paddingTop: '12px',
            borderTop: '1px solid var(--line)',
          }}
        >
          {sections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              style={{
                display: 'flex',
                gap: '12px',
                padding: '9px 0',
                font: '400 14px/1.35 var(--font-body)',
                color: 'var(--text)',
              }}
              className="hover-brand"
            >
              <span style={{ font: '400 11px/1.6 var(--font-code)', color: 'var(--text-3)' }}>
                {s.n}
              </span>
              {s.h}
            </a>
          ))}
        </nav>
      </aside>
      <article
        style={{
          flex: '2 1 480px',
          minWidth: '0',
          maxWidth: 'var(--read-max)',
          display: 'flex',
          flexDirection: 'column',
          gap: '44px',
        }}
      >
        <div
          role="note"
          style={{
            display: 'flex',
            gap: '14px',
            alignItems: 'flex-start',
            padding: '18px 20px',
            background: 'var(--sunken)',
            border: '1px solid var(--line-strong)',
          }}
        >
          <span
            style={{
              flex: 'none',
              width: '22px',
              height: '22px',
              borderRadius: '50%',
              border: '1.5px solid var(--text-2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              font: '600 12px/1 var(--font-body)',
              color: 'var(--text-2)',
            }}
          >
            i
          </span>
          <span style={{ font: '400 15px/1.55 var(--font-body)', color: 'var(--text-2)' }}>
            Placeholder text. Our lawyer is writing the real notice; nothing here is final, and it
            isn’t legal advice.
          </span>
        </div>
        {sections.map((s) => (
          <section
            key={s.id}
            id={s.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              scrollMarginTop: '96px',
            }}
          >
            <span
              style={{
                font: '400 11px/1 var(--font-code)',
                letterSpacing: '.12em',
                color: 'var(--text-3)',
              }}
            >
              {s.n}
            </span>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(26px,2.6vw,34px)/1.12 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            >
              {s.h}
            </h2>
            <p
              style={{
                margin: '0',
                font: '400 17px/1.75 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              {s.p}
            </p>
          </section>
        ))}
      </article>
    </section>
  );
}
