import type { BuyerCraftPage } from '@kalakar/contracts/buyer';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Seal } from '../../../../components/brand';
import { PieceCard } from '../../../../components/piece-card';
import { Photo } from '../../../../components/picture';
import { Reveal } from '../../../../components/reveal';
import { read } from '../../../../lib/api';
import { date } from '../../../../lib/format';

interface Props {
  params: Promise<{ slug: string }>;
}
const load = async (slug: string) => read('craft', { slug }, (moved) => `/crafts/${moved}`);
const pad = (i: number) => String(i + 1).padStart(2, '0');
const PORTRAIT = 'linear-gradient(160deg,#CDBDA6,#A99377)';
const STATUS = { registered: 'Registered', lapsed: 'Lapsed', removed: 'Removed' } as const;
const GI_MEANS =
  'A Geographical Indication is a legal registration that ties a craft to the place it comes from. Only producers in the registered territory, working by the traditional method, may sell under its name. It protects the makers, and it means the name on the label is true.';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load((await params).slug)).name };
}

const num: CSSProperties = {
  font: '400 11px/1 var(--font-code)',
  letterSpacing: '.12em',
  color: 'var(--text-3)',
};
const h2: CSSProperties = {
  margin: '0',
  font: '500 clamp(30px,3.2vw,44px)/1.05 var(--font-display)',
  fontVariationSettings: 'var(--display-axes)',
  letterSpacing: '-.01em',
};
const side: CSSProperties = {
  flex: '1 1 220px',
  maxWidth: '320px',
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
};
const chip: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  minHeight: '40px',
  padding: '0 14px',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-pill)',
  font: '400 13px/1 var(--font-body)',
  color: 'var(--text)',
  whiteSpace: 'nowrap',
};

function GiCard({ g, sample }: { g: BuyerCraftPage['gi'][number]; sample: boolean }) {
  const rows: readonly (readonly [string, string, boolean])[] = [
    ['GI name', g.giName, false],
    ['Registration no.', g.registrationNumber, true],
    ['Protected scope', g.protectedScope, false],
    ['Registered proprietor', g.registeredProprietor, false],
    ['Territory', g.territory, false],
    ['Status', STATUS[g.status], false],
    ['Valid until', date(g.validUntil), true],
  ];
  return (
    <div
      data-reveal=""
      data-delay="1"
      style={{ background: 'var(--bg)', border: '1px solid var(--trust-line)' }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          padding: '16px 22px',
          background: 'var(--trust-bg)',
          borderBottom: '1px solid var(--trust-line)',
        }}
      >
        <span
          style={{
            font: '500 11px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color: 'var(--trust)',
          }}
        >
          The registration, word for word
        </span>
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            font: '500 12.5px/1 var(--font-body)',
            color: 'var(--trust)',
          }}
        >
          <span
            style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--trust)' }}
          />
          {STATUS[g.status]}
        </span>
      </div>
      <dl style={{ margin: '0', padding: '4px 22px 8px' }}>
        {rows.map(([k, v, mono]) => (
          <div
            key={k}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))',
              gap: '6px 24px',
              padding: '15px 0',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <dt
              style={{
                font: '400 11px/1.6 var(--font-code)',
                letterSpacing: '.08em',
                textTransform: 'uppercase',
                color: 'var(--text-3)',
              }}
            >
              {k}
            </dt>
            <dd
              style={
                mono
                  ? { margin: '0', font: '400 15px/1.5 var(--font-code)', letterSpacing: '.04em' }
                  : { margin: '0', font: '400 15.5px/1.55 var(--font-body)', textWrap: 'pretty' }
              }
            >
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <p
        style={{
          margin: '0',
          padding: '12px 22px 16px',
          font: '400 12.5px/1.5 var(--font-body)',
          color: 'var(--text-3)',
        }}
      >
        Copied exactly from the registration.
        {sample ? ' This sample registration is invented, for testing.' : ''}
      </p>
    </div>
  );
}

/** Craft.dc.html (README §8, 09): its words, its GI registration where it has one, pieces, makers. */
export default async function CraftPage({ params }: Props) {
  const { slug } = await params;
  const [craft, atlas] = await Promise.all([load(slug), read('crafts', {})]);
  const hasGi = craft.gi.length > 0;
  const history = craft.history.paragraphs.join(' ');
  const technique = [...craft.technique.paragraphs, ...craft.technique.items];
  const toc: readonly (readonly [string, string])[] = [
    ...(history === '' ? [] : [['History', '#history'] as const]),
    ...(technique.length === 0 ? [] : [['Technique', '#technique'] as const]),
    ...(craft.genuine.items.length === 0 ? [] : [['How to tell', '#genuine'] as const]),
    [hasGi ? 'GI registration' : 'No GI', '#gi'],
    ...(craft.care.items.length === 0 ? [] : [['Care', '#care'] as const]),
    ['Pieces', '#pieces'],
    ['Makers', '#makers'],
  ];
  const n = new Map(toc.map(([, href], i) => [href, pad(i)]));
  const villages = [
    ...new Set(craft.makers.flatMap((m) => (m.village === null ? [] : [m.village]))),
  ];
  const others = atlas.filter((c) => c.slug !== craft.slug && c.pieces > 0).slice(0, 5);
  return (
    <Reveal
      style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-body)' }}
    >
      <section
        data-screen-label="Craft"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(16px,2.4vw,28px) var(--gutter) clamp(56px,7vw,104px)',
        }}
      >
        <nav
          aria-label="Breadcrumb"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            marginBottom: 'clamp(20px,3vw,40px)',
            font: '400 12.5px/1.4 var(--font-body)',
            color: 'var(--text-3)',
          }}
        >
          <Link href="/crafts" style={{ color: 'var(--text-3)' }}>
            Craft atlas
          </Link>
          <span>/</span>
          <span style={{ color: 'var(--text)' }}>{craft.name}</span>
        </nav>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'clamp(32px,6vw,96px)',
            alignItems: 'flex-end',
          }}
        >
          <div
            style={{
              flex: '1.2 1 460px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '22px',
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
              Craft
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
              {craft.name}
            </h1>
            {craft.summary !== null && (
              <p
                style={{
                  margin: '0',
                  maxWidth: '600px',
                  font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                {craft.summary}
              </p>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '4px' }}>
              {hasGi && (
                <a
                  href="#gi"
                  style={{
                    ...chip,
                    gap: '8px',
                    background: 'var(--trust-bg)',
                    border: '1px solid var(--trust-line)',
                    font: '500 13px/1 var(--font-body)',
                    color: 'var(--trust)',
                  }}
                >
                  <span style={{ font: '600 12px/1 system-ui,sans-serif' }}>✓</span>GI registered
                </a>
              )}
              <a href="#pieces" style={chip}>
                Pieces in this craft
              </a>
              <a href="#makers" style={chip}>
                Villages and makers
              </a>
            </div>
          </div>
          <div
            data-reveal=""
            style={{
              flex: '1 1 340px',
              maxWidth: '560px',
              minWidth: '0',
              position: 'relative',
              aspectRatio: '4/5',
              overflow: 'hidden',
            }}
          >
            <Photo
              picture={craft.pieces[0]?.picture ?? null}
              wanted={1100}
              alt={craft.name}
              caption={`photo · ${craft.name.toLowerCase()}, close`}
            />
          </div>
        </div>
      </section>

      <nav
        aria-label="On this page"
        style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}
      >
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: '0 var(--gutter)',
            display: 'flex',
            gap: 'clamp(18px,2.6vw,36px)',
            overflowX: 'auto',
            scrollbarWidth: 'none',
          }}
        >
          {toc.map(([label, href], i) => (
            <a
              key={href}
              href={href}
              style={{
                flex: 'none',
                display: 'flex',
                alignItems: 'baseline',
                gap: '8px',
                padding: '18px 0',
                font: '400 14px/1 var(--font-body)',
                color: 'var(--text)',
                whiteSpace: 'nowrap',
              }}
              className="hover-brand"
            >
              <span style={{ font: '400 11px/1 var(--font-code)', color: 'var(--text-3)' }}>
                {pad(i)}
              </span>
              {label}
            </a>
          ))}
        </div>
      </nav>

      {history !== '' && (
        <section
          id="history"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,120px) var(--gutter)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '24px clamp(32px,6vw,96px)',
            scrollMarginTop: '80px',
          }}
        >
          <div style={side}>
            <span style={num}>{n.get('#history')}</span>
            <h2 style={h2}>History</h2>
          </div>
          <p
            data-reveal=""
            style={{
              flex: '2.6 1 480px',
              minWidth: '0',
              margin: '0',
              maxWidth: '880px',
              font: '400 clamp(24px,2.6vw,36px)/1.3 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              textWrap: 'pretty',
            }}
          >
            {history}
          </p>
        </section>
      )}

      {technique.length > 0 && (
        <section id="technique" style={{ background: 'var(--sunken)', scrollMarginTop: '80px' }}>
          <div
            style={{
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: 'clamp(64px,8vw,120px) var(--gutter)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '32px clamp(32px,6vw,96px)',
            }}
          >
            <div style={side}>
              <span style={num}>{n.get('#technique')}</span>
              <h2 style={h2}>How it is made</h2>
            </div>
            <ol
              style={{
                flex: '2.6 1 480px',
                minWidth: '0',
                margin: '0',
                padding: '0',
                listStyle: 'none',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))',
                gap: 'clamp(28px,3vw,44px) clamp(20px,2.4vw,36px)',
              }}
            >
              {technique.map((t, i) => (
                <li
                  key={t}
                  data-reveal=""
                  data-delay={i % 4}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                    paddingTop: '18px',
                    borderTop: '1px solid var(--line-strong)',
                  }}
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
                  <span style={{ font: '400 16px/1.6 var(--font-body)', textWrap: 'pretty' }}>
                    {t}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      {craft.genuine.items.length > 0 && (
        <section
          id="genuine"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,120px) var(--gutter)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '32px clamp(32px,6vw,96px)',
            scrollMarginTop: '80px',
          }}
        >
          <div style={{ ...side, gap: '14px' }}>
            <span style={num}>{n.get('#genuine')}</span>
            <h2 style={h2}>How to tell a genuine piece</h2>
            <p
              style={{
                margin: '0',
                font: '400 15px/1.6 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              What to look for, whether you buy from us or anywhere else.
            </p>
          </div>
          <div
            style={{
              flex: '2.6 1 480px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '26px',
            }}
          >
            <ul
              style={{
                margin: '0',
                padding: '0',
                listStyle: 'none',
                display: 'flex',
                flexDirection: 'column',
                borderTop: '1px solid var(--line)',
              }}
            >
              {craft.genuine.items.map((t) => (
                <li
                  key={t}
                  data-reveal=""
                  style={{
                    display: 'flex',
                    gap: '16px',
                    alignItems: 'flex-start',
                    padding: '20px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span
                    style={{
                      flex: 'none',
                      width: '26px',
                      height: '26px',
                      marginTop: '1px',
                      borderRadius: '50%',
                      background: 'var(--trust-bg)',
                      color: 'var(--trust)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      font: '600 13px/1 system-ui,sans-serif',
                    }}
                  >
                    ✓
                  </span>
                  <span
                    style={{
                      font: '400 clamp(17px,1.5vw,20px)/1.5 var(--font-body)',
                      textWrap: 'pretty',
                    }}
                  >
                    {t}
                  </span>
                </li>
              ))}
            </ul>
            <Link
              href="/verify"
              style={{
                alignSelf: 'flex-start',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                whiteSpace: 'nowrap',
                font: '500 14px/1 var(--font-body)',
              }}
            >
              <Seal
                small
                ink="#6A1525"
                ground="#F5F0E7"
                style={{ width: '26px', height: '26px' }}
              />
              Bought from Kalakar? Check its tag →
            </Link>
          </div>
        </section>
      )}

      <section
        id="gi"
        style={{
          background: 'var(--surface)',
          borderTop: '1px solid var(--line)',
          borderBottom: '1px solid var(--line)',
          scrollMarginTop: '80px',
        }}
      >
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,120px) var(--gutter)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '32px clamp(32px,6vw,96px)',
          }}
        >
          <div style={side}>
            <span style={num}>{n.get('#gi')}</span>
            <h2 style={h2}>{hasGi ? 'Geographical Indication' : 'No GI registration'}</h2>
          </div>
          <div
            style={{
              flex: '2.6 1 480px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '28px',
            }}
          >
            {hasGi ? (
              <>
                {(craft.giContext.paragraphs.length > 0
                  ? craft.giContext.paragraphs
                  : [GI_MEANS]
                ).map((p) => (
                  <p
                    key={p}
                    data-reveal=""
                    style={{
                      margin: '0',
                      maxWidth: 'var(--read-max)',
                      font: '400 17px/1.7 var(--font-body)',
                      color: 'var(--text-2)',
                      textWrap: 'pretty',
                    }}
                  >
                    {p}
                  </p>
                ))}
                {craft.gi.map((g) => (
                  <GiCard key={g.registrationNumber} g={g} sample={craft.isSample} />
                ))}
              </>
            ) : (
              <div
                data-reveal=""
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                  maxWidth: 'var(--read-max)',
                }}
              >
                <p
                  style={{
                    margin: '0',
                    font: '400 clamp(22px,2.2vw,30px)/1.3 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                    textWrap: 'pretty',
                  }}
                >
                  {craft.name} has no GI registration.
                </p>
                <p
                  style={{
                    margin: '0',
                    font: '400 17px/1.7 var(--font-body)',
                    color: 'var(--text-2)',
                    textWrap: 'pretty',
                  }}
                >
                  Not every craft has one. A Geographical Indication is paperwork about place, not a
                  verdict on quality, and plenty of fine traditions have never applied. Every{' '}
                  {craft.name} piece here is verified the same way as any other: by its maker, its
                  check at our hub, and its tag.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {craft.care.items.length > 0 && (
        <section
          id="care"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,120px) var(--gutter) clamp(40px,5vw,72px)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '32px clamp(32px,6vw,96px)',
            scrollMarginTop: '80px',
          }}
        >
          <div style={side}>
            <span style={num}>{n.get('#care')}</span>
            <h2 style={h2}>Care</h2>
          </div>
          <ol
            style={{
              flex: '2.6 1 480px',
              minWidth: '0',
              margin: '0',
              padding: '0',
              listStyle: 'none',
              borderTop: '1px solid var(--line)',
            }}
          >
            {craft.care.items.map((t, i) => (
              <li
                key={t}
                data-reveal=""
                style={{
                  display: 'grid',
                  gridTemplateColumns: '48px minmax(0,1fr)',
                  padding: '18px 0',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <span style={{ font: '400 12px/1.7 var(--font-code)', color: 'var(--text-3)' }}>
                  {pad(i)}
                </span>
                <span style={{ font: '400 16.5px/1.6 var(--font-body)', textWrap: 'pretty' }}>
                  {t}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section
        id="pieces"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(40px,5vw,72px) var(--gutter) clamp(64px,8vw,112px)',
          scrollMarginTop: '80px',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '16px',
            paddingBottom: '20px',
            marginBottom: 'clamp(28px,3vw,40px)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <span style={num}>{n.get('#pieces')}</span>
            <h2 style={h2}>Pieces in {craft.name}</h2>
          </div>
          <span
            style={{
              font: '400 11.5px/1.4 var(--font-code)',
              letterSpacing: '.06em',
              color: 'var(--text-3)',
            }}
          >
            Newest first
          </span>
        </div>
        {craft.pieces.length > 0 ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(150px,21vw,290px),1fr))',
              gap: 'clamp(32px,4vw,56px) clamp(14px,2vw,28px)',
            }}
          >
            {craft.pieces.map((c, i) => (
              <div key={c.listing} data-reveal="" data-delay={i % 4}>
                <PieceCard p={c} />
              </div>
            ))}
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: '16px',
              padding: 'clamp(24px,4vw,48px) 0',
            }}
          >
            <span
              style={{
                font: '500 clamp(28px,3vw,40px)/1.1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                textWrap: 'balance',
              }}
            >
              No {craft.name} pieces yet.
            </span>
            <p
              style={{
                margin: '0',
                maxWidth: '560px',
                font: '400 16px/1.65 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              The first ones are still being made. Meanwhile, these crafts have pieces ready to see:
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {others.map((l) => (
                <Link
                  key={l.slug}
                  href={`/crafts/${l.slug}`}
                  style={{
                    padding: '10px 14px',
                    border: '1px solid var(--line-strong)',
                    borderRadius: 'var(--radius-pill)',
                    font: '400 14px/1 var(--font-body)',
                    color: 'var(--text)',
                    whiteSpace: 'nowrap',
                  }}
                  className="chip-hover"
                >
                  {l.name}
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>

      <section id="makers" style={{ background: 'var(--sunken)', scrollMarginTop: '80px' }}>
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,112px) var(--gutter)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '32px clamp(32px,6vw,96px)',
          }}
        >
          <div style={{ ...side, gap: '14px' }}>
            <span style={num}>{n.get('#makers')}</span>
            <h2 style={h2}>Villages and makers</h2>
            <p
              style={{
                margin: '0',
                font: '400 15px/1.6 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              Only makers who have chosen to be shown appear here. Villages, never addresses.
            </p>
          </div>
          <div
            style={{
              flex: '2.6 1 480px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '26px',
            }}
          >
            {craft.makers.length > 0 ? (
              <>
                {villages.length > 0 && (
                  <div
                    style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}
                  >
                    <span
                      style={{
                        marginRight: '6px',
                        font: '500 11px/1 var(--font-body)',
                        letterSpacing: 'var(--track-label)',
                        textTransform: 'uppercase',
                        color: 'var(--text-3)',
                      }}
                    >
                      Villages
                    </span>
                    {villages.map((v) => (
                      <span
                        key={v}
                        style={{
                          padding: '9px 14px',
                          background: 'var(--bg)',
                          borderRadius: 'var(--radius-pill)',
                          font: '400 14px/1 var(--font-body)',
                        }}
                      >
                        {v}
                      </span>
                    ))}
                  </div>
                )}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))',
                    gap: '16px',
                  }}
                >
                  {craft.makers.map((m) => (
                    <Link
                      key={m.artisan}
                      data-reveal=""
                      href={`/makers/${m.artisan}`}
                      style={{
                        display: 'flex',
                        gap: '18px',
                        alignItems: 'center',
                        padding: '16px',
                        background: 'var(--bg)',
                        border: '1px solid var(--line)',
                        color: 'var(--text)',
                      }}
                      className="chip-hover"
                    >
                      <span
                        style={{
                          position: 'relative',
                          width: '72px',
                          height: '90px',
                          flex: 'none',
                          overflow: 'hidden',
                        }}
                      >
                        <Photo picture={m.portrait} wanted={160} alt={m.name} ground={PORTRAIT} />
                      </span>
                      <span
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '7px',
                          minWidth: '0',
                        }}
                      >
                        <span
                          style={{
                            font: '500 21px/1.15 var(--font-display)',
                            fontVariationSettings: 'var(--display-axes)',
                          }}
                        >
                          {m.name}
                        </span>
                        {m.village !== null && (
                          <span
                            style={{
                              font: '400 12px/1 var(--font-code)',
                              letterSpacing: '.06em',
                              color: 'var(--text-3)',
                            }}
                          >
                            {m.village}
                          </span>
                        )}
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            ) : (
              <p
                style={{
                  margin: '0',
                  maxWidth: '560px',
                  font: '400 17px/1.65 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                No {craft.name} makers are shown yet. They appear here once they agree to be.
              </p>
            )}
          </div>
        </div>
      </section>
    </Reveal>
  );
}
