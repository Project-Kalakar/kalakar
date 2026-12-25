import { Recordings } from '../../../../components/recordings';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PieceCard } from '../../../../components/piece-card';
import { Photo } from '../../../../components/picture';
import { Reveal } from '../../../../components/reveal';
import { read } from '../../../../lib/api';
import { firstName } from '../../../../lib/format';

interface Props {
  params: Promise<{ artisan: string }>;
}
const ARTISAN = /^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const PORTRAIT = 'linear-gradient(160deg,#CDBDA6,#A99377)';
const pill = {
  padding: '10px 14px',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-pill)',
  font: '400 14px/1 var(--font-body)',
  color: 'var(--text)',
  whiteSpace: 'nowrap',
} as const;
const grid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(150px,21vw,290px),1fr))',
  gap: 'clamp(32px,4vw,56px) clamp(14px,2vw,28px)',
} as const;

const load = async (artisan: string) => {
  // An address that is not a maker's ID is simply not found.
  if (!ARTISAN.test(artisan)) notFound();
  return read('maker', { artisan });
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load((await params).artisan);
  return { title: page.maker?.name ?? 'Maker not shown' };
}

/**
 * Artisan.dc.html (README §8, 11): the maker's consented fields only. Not shown: no name, story,
 * portrait or village, and useful ways onward (brief, facts 1 and 2). No quote until R-0020.
 */
export default async function MakerPage({ params }: Props) {
  const page = await load((await params).artisan);
  const { maker } = page;
  const [primary] = page.crafts;
  if (maker === null) {
    const links = [
      ...page.crafts.map((c) => ({ label: `Browse ${c.name}`, href: `/crafts/${c.slug}` })),
      { label: 'Every piece', href: '/search' },
      { label: 'Verify a tag', href: '/verify' },
    ];
    return (
      <section
        data-screen-label="Maker not shown"
        style={{
          maxWidth: '1040px',
          margin: '0 auto',
          padding: 'clamp(64px,10vw,160px) var(--gutter)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(32px,5vw,72px)',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            width: 'clamp(140px,16vw,200px)',
            aspectRatio: '4/5',
            flex: 'none',
            boxSizing: 'border-box',
            border: '1px dashed var(--line-strong)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span
            style={{
              padding: '0 12px',
              font: '400 10.5px/1.4 var(--font-code)',
              color: 'var(--text-3)',
              textAlign: 'center',
            }}
          >
            No portrait
          </span>
        </div>
        <div
          style={{
            flex: '1 1 380px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
          }}
        >
          <span
            style={{
              font: '500 11px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            Maker profile
          </span>
          <h1
            style={{
              margin: '0',
              font: '500 clamp(40px,5vw,72px)/1 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.02em',
              textWrap: 'balance',
            }}
          >
            This maker is <i style={{ fontWeight: '400' }}>no longer shown.</i>
          </h1>
          <p
            style={{
              margin: '0',
              maxWidth: '560px',
              font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            They asked us to stop showing their name, story and portrait, so we have, on every page.
            Their pieces are still on Kalakar, and each one keeps its full, verified record.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '4px' }}>
            {links.map((l) => (
              <Link key={l.href} href={l.href} style={pill} className="chip-hover">
                {l.label}
              </Link>
            ))}
          </div>
        </div>
      </section>
    );
  }
  const first = firstName(maker.name);
  // The story in two paragraphs, as the design sets it.
  const sentences = maker.story.paragraphs
    .join(' ')
    .split(/(?<=\.)\s+/)
    .filter(Boolean);
  const half = Math.ceil(sentences.length / 2);
  const story = [sentences.slice(0, half).join(' '), sentences.slice(half).join(' ')].filter(
    (t) => t !== '',
  );
  return (
    <Reveal
      style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-body)' }}
    >
      <section
        data-screen-label="Artisan"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(16px,2.4vw,28px) var(--gutter) clamp(64px,8vw,112px)',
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
          {primary !== undefined && (
            <>
              <Link href={`/crafts/${primary.slug}`} style={{ color: 'var(--text-3)' }}>
                {primary.name}
              </Link>
              <span>/</span>
            </>
          )}
          <span style={{ color: 'var(--text)' }}>{maker.name}</span>
        </nav>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'clamp(32px,6vw,96px)',
            alignItems: 'flex-start',
          }}
        >
          <figure
            style={{
              flex: '1 1 320px',
              maxWidth: '540px',
              minWidth: '0',
              margin: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div
              data-reveal=""
              style={{ position: 'relative', aspectRatio: '4/5', overflow: 'hidden' }}
            >
              <Photo
                picture={maker.portrait}
                wanted={1080}
                alt={maker.name}
                ground={PORTRAIT}
                caption={`portrait · ${maker.name} at work`}
                captionInk="var(--ink-700)"
              />
            </div>
            {maker.portrait !== null && (
              <figcaption
                style={{ font: '400 12.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}
              >
                Portrait shown with {first}’s consent.
              </figcaption>
            )}
          </figure>
          <div
            style={{
              flex: '1.25 1 420px',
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
              Maker
              {page.crafts.length === 0 ? '' : ` · ${page.crafts.map((c) => c.name).join(', ')}`}
            </span>
            <h1
              style={{
                margin: '0',
                font: '500 clamp(48px,6.4vw,96px)/.96 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.02em',
                textWrap: 'balance',
              }}
            >
              {maker.name}
            </h1>
            {maker.village !== null && (
              <span
                style={{
                  font: '400 13px/1 var(--font-code)',
                  letterSpacing: '.08em',
                  color: 'var(--text-3)',
                }}
              >
                {maker.village}
              </span>
            )}
            {story.map((t) => (
              <p
                key={t}
                style={{
                  margin: '0',
                  maxWidth: 'var(--read-max)',
                  font: '400 17px/1.75 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                {t}
              </p>
            ))}
            {page.crafts.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '8px',
                  paddingTop: '4px',
                }}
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
                  Crafts
                </span>
                {page.crafts.map((c) => (
                  <Link key={c.slug} href={`/crafts/${c.slug}`} style={pill} className="chip-hover">
                    {c.name} →
                  </Link>
                ))}
              </div>
            )}
            <p
              style={{
                margin: '0',
                paddingTop: '18px',
                borderTop: '1px solid var(--line)',
                maxWidth: 'var(--read-max)',
                font: '400 13px/1.6 var(--font-body)',
                color: 'var(--text-3)',
                textWrap: 'pretty',
              }}
            >
              Kalakar shows only what {first} has chosen to make public: name, village, story and
              portrait. {first} can withdraw it at any time.
            </p>
          </div>
        </div>
      </section>
      <Recordings title={first + ' at work'} videos={page.videos} />

      <section
        data-screen-label="Their pieces"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: '0 var(--gutter) clamp(80px,10vw,144px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'clamp(56px,7vw,96px)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(24px,3vw,36px)' }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: '16px',
              paddingBottom: '18px',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <h2
              style={{
                margin: '0',
                font: '500 clamp(30px,3.2vw,44px)/1.05 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            >
              Available from {first}
            </h2>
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
          {page.available.length > 0 ? (
            <div style={grid}>
              {page.available.map((c, i) => (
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
                gap: '14px',
              }}
            >
              <p
                style={{
                  margin: '0',
                  maxWidth: '560px',
                  font: '400 17px/1.65 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                Nothing of {first}’s is available right now. The next piece is on the workbench.
              </p>
              {primary !== undefined && (
                <Link
                  href={`/crafts/${primary.slug}`}
                  style={{
                    whiteSpace: 'nowrap',
                    paddingBottom: '4px',
                    borderBottom: '1px solid currentColor',
                    font: '500 14px/1 var(--font-body)',
                  }}
                >
                  More {primary.name} →
                </Link>
              )}
            </div>
          )}
        </div>
        {page.sold.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(24px,3vw,36px)' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'flex-end',
                gap: '16px',
                paddingBottom: '18px',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <h2
                style={{
                  margin: '0',
                  font: '500 clamp(30px,3.2vw,44px)/1.05 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Found a home
              </h2>
              <span style={{ font: '400 13.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
                Sold pieces keep their pages and their stories.
              </span>
            </div>
            <div style={grid}>
              {page.sold.map((c, i) => (
                <div key={c.listing} data-reveal="" data-delay={i % 4}>
                  <PieceCard p={c} />
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </Reveal>
  );
}
