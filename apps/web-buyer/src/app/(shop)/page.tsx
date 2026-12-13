import Link from 'next/link';
import { Seal } from '../../components/brand';
import { BeginWalk, GalleryWalk } from '../../components/gallery-walk';
import { PieceCard } from '../../components/piece-card';
import { makerLine, priceLine } from '../../lib/card';
import { Photo } from '../../components/picture';
import { Reveal } from '../../components/reveal';
import { VerifyBand } from '../../components/verify-band';
import { read } from '../../lib/api';
import { firstName } from '../../lib/format';

const label = (color: string) =>
  ({
    font: '500 11px/1 var(--font-body)',
    letterSpacing: 'var(--track-label)',
    textTransform: 'uppercase',
    color,
  }) as const;
const textLink = {
  whiteSpace: 'nowrap',
  paddingBottom: '4px',
  borderBottom: '1px solid currentColor',
  font: '500 14px/1 var(--font-body)',
} as const;
const PORTRAIT = 'linear-gradient(160deg,#CDBDA6,#A99377)';

/** Home.dc.html: a gallery walk and a craft journal (README §8, 01). Picks: decision 0070. */
export default async function Home() {
  const home = await read('home', {});
  const { hero, feature } = home;
  const month = new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());
  const side = [
    home.craftStory === null
      ? null
      : {
          href: `/crafts/${home.craftStory.slug}`,
          kicker: `Craft · ${home.craftStory.name}`,
          title: 'How to tell a genuine piece',
          line: home.craftStory.line,
          picture: home.craftStory.picture,
        },
    home.collectionStory === null
      ? null
      : {
          href: `/collections/${home.collectionStory.slug}`,
          kicker: 'Collection',
          title: home.collectionStory.title,
          line: home.collectionStory.line,
          picture: home.collectionStory.picture,
        },
  ].filter((story) => story !== null);

  return (
    <Reveal
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        color: 'var(--text)',
        fontFamily: 'var(--font-body)',
      }}
    >
      <section
        data-screen-label="Hero"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(28px,5vw,72px) var(--gutter) clamp(64px,8vw,112px)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(36px,6vw,96px)',
          alignItems: 'flex-end',
        }}
      >
        <div
          style={{
            flex: '1 1 460px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: 'clamp(22px,2.6vw,32px)',
          }}
        >
          <span style={label('var(--brand)')}>Handmade in India · Every piece one of one</span>
          <h1
            style={{
              margin: '0',
              // 71 px at the least, as the design's phone screenshot (decision 0079; its file says 54).
              font: '500 clamp(71px,7.6vw,120px)/.94 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.025em',
              textWrap: 'balance',
            }}
          >
            Every piece has a <i style={{ fontWeight: '400' }}>maker.</i>
          </h1>
          <div
            className="hero-rule"
            style={{
              width: 'clamp(96px,12vw,168px)',
              height: '1.5px',
              background: 'var(--brand)',
              transformOrigin: 'left',
            }}
          />
          <p
            style={{
              margin: '0',
              maxWidth: '480px',
              font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            Handmade objects from India’s craft traditions, each the only one of its kind. Every
            piece carries its story from the maker’s hands to yours, on a tag you can check.
          </p>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '14px 28px',
              paddingTop: '4px',
            }}
          >
            {home.walk.length > 0 && <BeginWalk />}
            <Link href="/verify" style={textLink}>
              Verify a tag →
            </Link>
          </div>
        </div>
        {hero !== null && (
          <figure
            style={{
              flex: '1 1 380px',
              maxWidth: '600px',
              margin: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <Link
              href={`/pieces/${hero.slug}`}
              aria-label={hero.title}
              style={{
                position: 'relative',
                display: 'block',
                aspectRatio: '4/5',
                overflow: 'hidden',
                background: 'var(--sunken)',
              }}
            >
              <Photo
                picture={hero.picture}
                wanted={1200}
                alt={hero.title}
                caption={`photo · ${hero.title.toLowerCase()}`}
                className="hero-zoom"
                style={{ transition: 'transform 1.6s var(--ease-out)' }}
              />
              <span
                style={{
                  position: 'absolute',
                  left: '14px',
                  top: '14px',
                  padding: '6px 8px 5px',
                  background: 'var(--surface)',
                  font: '500 9.5px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  color: 'var(--text)',
                }}
              >
                One of one
              </span>
            </Link>
            <figcaption
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto minmax(0,1fr) auto',
                gap: '8px 18px',
                alignItems: 'baseline',
                paddingTop: '14px',
                borderTop: '1px solid var(--text)',
              }}
            >
              <span style={{ font: '400 11px/1 var(--font-code)', color: 'var(--text-3)' }}>
                No. 001
              </span>
              <span
                style={{
                  font: '500 21px/1.2 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                {hero.title}
              </span>
              <span style={{ font: '500 15px/1 var(--font-body)' }}>{priceLine(hero)}</span>
              <span />
              <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
                {hero.craft?.name ?? ''} · {makerLine(hero)}
              </span>
              <Link
                href={`/pieces/${hero.slug}`}
                style={{ font: '500 13px/1.4 var(--font-body)', whiteSpace: 'nowrap' }}
              >
                Follow its thread →
              </Link>
            </figcaption>
          </figure>
        )}
      </section>

      {home.walk.length > 0 && <GalleryWalk walk={home.walk} month={month} />}

      {(feature !== null || side.length > 0) && (
        <section
          data-screen-label="Craft journal"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(72px,9vw,136px) var(--gutter) clamp(56px,7vw,96px)',
          }}
        >
          <div
            data-reveal=""
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: '20px',
              marginBottom: 'clamp(32px,4vw,56px)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <span style={label('var(--brand)')}>Craft journal</span>
              <h2
                style={{
                  margin: '0',
                  font: '500 clamp(36px,4.6vw,64px)/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                  letterSpacing: '-.015em',
                }}
              >
                The hands behind the work
              </h2>
            </div>
            <Link href="/crafts" style={textLink}>
              Open the craft atlas →
            </Link>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'clamp(32px,4vw,64px)' }}>
            {feature !== null && (
              <Link
                data-reveal=""
                href={`/makers/${feature.artisan}`}
                style={{
                  flex: '1.4 1 520px',
                  minWidth: '0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '22px',
                  color: 'var(--text)',
                }}
              >
                <div style={{ position: 'relative', aspectRatio: '5/4', overflow: 'hidden' }}>
                  <Photo
                    picture={feature.portrait}
                    wanted={1100}
                    alt={feature.name}
                    ground={PORTRAIT}
                    caption={`portrait · ${feature.name} at work, with consent`}
                    captionInk="var(--ink-700)"
                  />
                </div>
                <span style={label('var(--text-3)')}>
                  Maker{feature.village === null ? '' : ` · ${feature.village}`}
                </span>
                {feature.story.paragraphs[0] !== undefined && (
                  <p
                    style={{
                      margin: '0',
                      maxWidth: '560px',
                      font: '400 16px/1.65 var(--font-body)',
                      color: 'var(--text-2)',
                      textWrap: 'pretty',
                    }}
                  >
                    {feature.story.paragraphs[0]}
                  </p>
                )}
                <span
                  style={{
                    alignSelf: 'flex-start',
                    paddingBottom: '4px',
                    borderBottom: '1px solid var(--trust)',
                    font: '500 14px/1 var(--font-body)',
                    color: 'var(--trust)',
                  }}
                >
                  Read {firstName(feature.name)}’s story →
                </span>
              </Link>
            )}
            <div
              style={{
                flex: '1 1 320px',
                minWidth: '0',
                display: 'flex',
                flexDirection: 'column',
                gap: 'clamp(32px,4vw,48px)',
              }}
            >
              {side.map((j) => (
                <Link
                  key={j.href}
                  data-reveal=""
                  data-delay="1"
                  href={j.href}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                    color: 'var(--text)',
                  }}
                >
                  <div style={{ position: 'relative', aspectRatio: '16/10', overflow: 'hidden' }}>
                    <Photo picture={j.picture} wanted={700} alt="" />
                  </div>
                  <span style={label('var(--text-3)')}>{j.kicker}</span>
                  <span
                    style={{
                      font: '500 clamp(22px,2vw,28px)/1.15 var(--font-display)',
                      fontVariationSettings: 'var(--display-axes)',
                      textWrap: 'balance',
                    }}
                  >
                    {j.title}
                  </span>
                  {j.line !== null && (
                    <span
                      style={{
                        font: '400 14.5px/1.6 var(--font-body)',
                        color: 'var(--text-2)',
                        textWrap: 'pretty',
                      }}
                    >
                      {j.line}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {home.newest.length > 0 && (
        <section
          data-screen-label="Newest"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(40px,5vw,72px) var(--gutter) clamp(72px,9vw,128px)',
          }}
        >
          <div
            data-reveal=""
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: '20px',
              paddingBottom: '22px',
              marginBottom: 'clamp(28px,3vw,40px)',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span style={label('var(--text-3)')}>Just in from the hub</span>
              <h2
                style={{
                  margin: '0',
                  font: '500 clamp(30px,3.2vw,44px)/1.05 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Newest pieces
              </h2>
            </div>
            <Link href="/search" style={textLink}>
              See every piece →
            </Link>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(150px,21vw,280px),1fr))',
              gap: 'clamp(28px,3vw,44px) clamp(14px,2vw,28px)',
            }}
          >
            {home.newest.map((c, i) => (
              <div key={c.listing} data-reveal="" data-delay={i}>
                <PieceCard p={c} />
              </div>
            ))}
          </div>
        </section>
      )}

      <VerifyBand sample={home.sampleCode} />

      {home.archive.length > 0 && (
        <section
          data-screen-label="Found a home"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(72px,9vw,136px) var(--gutter) clamp(56px,7vw,96px)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'clamp(36px,5vw,80px)',
          }}
        >
          <div
            data-reveal=""
            style={{
              flex: '1 1 280px',
              maxWidth: '380px',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
            }}
          >
            <span style={label('var(--text-3)')}>Found a home</span>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(34px,3.8vw,52px)/1.02 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.015em',
                textWrap: 'balance',
              }}
            >
              Sold. <i style={{ fontWeight: '400' }}>Never forgotten.</i>
            </h2>
            <p
              style={{
                margin: '0',
                font: '400 16px/1.65 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              When a piece sells, its page stays up with its whole story. These have found their
              homes; their makers are making the next ones.
            </p>
            <Link href="/found-a-home" style={{ ...textLink, alignSelf: 'flex-start' }}>
              Visit the archive →
            </Link>
          </div>
          <div
            style={{
              flex: '3 1 540px',
              minWidth: '0',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(150px,18vw,240px),1fr))',
              gap: 'clamp(14px,2vw,28px)',
            }}
          >
            {home.archive.map((c, i) => (
              <div key={c.listing} data-reveal="" data-delay={i}>
                <PieceCard p={c} />
              </div>
            ))}
          </div>
        </section>
      )}

      <section
        data-screen-label="Gifting"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: '0 var(--gutter) clamp(80px,10vw,144px)',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'clamp(36px,6vw,96px)',
            paddingTop: 'clamp(56px,7vw,96px)',
            borderTop: '1px solid var(--line)',
          }}
        >
          <div
            data-reveal=""
            style={{
              flex: '1 1 400px',
              minWidth: '0',
              position: 'relative',
              aspectRatio: '5/4',
              background: 'linear-gradient(160deg,#E9DFCF,#D8C9B1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                width: '58%',
                aspectRatio: '4/3',
                background: 'var(--surface)',
                boxShadow: 'var(--shadow-lift)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Seal ink="#6A1525" ground="#F5F0E7" style={{ width: '30%', aspectRatio: '1' }} />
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
              photo · gift box, sealed with lac
            </span>
          </div>
          <div
            data-reveal=""
            data-delay="1"
            style={{
              flex: '1 1 380px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '20px',
            }}
          >
            <span style={label('var(--brand)')}>Corporate gifting</span>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(36px,4.2vw,58px)/1.02 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.015em',
                textWrap: 'balance',
              }}
            >
              Gifts no one else <i style={{ fontWeight: '400' }}>can give.</i>
            </h2>
            <p
              style={{
                margin: '0',
                maxWidth: '480px',
                font: '400 16px/1.65 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              Every person on your list receives a different piece, each with its own maker, tag and
              story card. We do the choosing, the wrapping and the paperwork.
            </p>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderTop: '1px solid var(--line)',
              }}
            >
              {[
                'One of one, for every recipient',
                'Sealed box, story card and verifiable tag',
                'One enquiry, one invoice',
              ].map((promise, i) => (
                <span
                  key={promise}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '16px',
                    padding: '14px 0',
                    borderBottom: '1px solid var(--line)',
                    font: '400 15px/1.4 var(--font-body)',
                  }}
                >
                  {promise}
                  <span
                    style={{ font: '400 11px/1.4 var(--font-code)', color: 'var(--text-3)' }}
                  >{`0${String(i + 1)}`}</span>
                </span>
              ))}
            </div>
            <Link
              href="/gifting"
              style={{
                alignSelf: 'flex-start',
                minHeight: '52px',
                display: 'flex',
                alignItems: 'center',
                padding: '0 26px',
                background: 'var(--text)',
                color: 'var(--bg)',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
              }}
              className="ink-button"
            >
              Plan a gift
            </Link>
          </div>
        </div>
      </section>
    </Reveal>
  );
}
