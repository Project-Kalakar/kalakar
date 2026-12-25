import { Recordings } from '../../../../components/recordings';
import { BuyArea } from '../../../../components/buy-area';
import type { BuyerPiecePage, BuyerTimelineStep } from '@kalakar/contracts/buyer';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Seal } from '../../../../components/brand';
import { PieceCard } from '../../../../components/piece-card';
import { badgeOf, priceLine } from '../../../../lib/card';
import { Photo } from '../../../../components/picture';
import {
  ProductPhotos,
  ShortlistSquare,
  ShortlistWide,
  WipChip,
  type ViewerPhoto,
} from '../../../../components/product-photos';
import { Reveal } from '../../../../components/reveal';
import { read } from '../../../../lib/api';
import { code as grouped, date, firstName, grams, size } from '../../../../lib/format';

interface Props {
  params: Promise<{ slug: string }>;
}

const label = (color: string) =>
  ({
    font: '500 11px/1 var(--font-body)',
    letterSpacing: 'var(--track-label)',
    textTransform: 'uppercase',
    color,
  }) as const;
const PORTRAIT = 'linear-gradient(160deg,#CDBDA6,#A99377)';

const load = async (slug: string) => read('piece', { slug }, (moved) => `/pieces/${moved}`);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const piece = await load((await params).slug);
  return { title: piece.card.title };
}

/** The public steps as the design names them (README §8, Product; kalakar-data.js `steps`). */
function stepText(step: BuyerTimelineStep, page: BuyerPiecePage): { t: string; n: string } | null {
  switch (step.kind) {
    case 'wip':
      return { t: 'Work in progress', n: '' };
    case 'hub':
      return { t: 'Arrived at the Kalakar hub', n: 'Unpacked, photographed and measured.' };
    case 'qc':
      return { t: 'Quality checked', n: 'Checked by hand against its photos, size and weight.' };
    case 'gi':
      return {
        t: 'GI verified for this piece',
        n: page.gi[0] === undefined ? '' : `Matches the ${page.gi[0].giName} registration.`,
      };
    case 'withheld':
      return {
        t: 'Maker’s identity withheld at their request',
        n: 'Their name, story and portrait are no longer shown. Every step below and above is still verified.',
      };
    case 'dispatched':
      return { t: 'Dispatched to its buyer', n: 'Packed with its story card and tag.' };
    case 'created':
    case 'other':
      return null;
  }
}

/** Product.dc.html (README §8, 02): its buy area is the buyer's own bag (decision 0096). */
export default async function PiecePage({ params }: Props) {
  const page = await load((await params).slug);
  const { card, maker } = page;
  const sold = card.availability === 'sold';
  const confidence = page.availabilityConfidence;
  const lapsed = confidence === 'lapsed';
  const reserved = card.availability === 'reserved';
  const craftHref = card.craft === null ? '/crafts' : `/crafts/${card.craft.slug}`;
  const craftName = card.craft?.name ?? '';
  const code = page.verificationRef === null ? null : grouped(page.verificationRef);
  const verifyHref = page.verificationRef === null ? '/verify' : `/verify/${page.verificationRef}`;
  // Finished photographs, then the work-in-progress ones the record cites (README §8).
  const photos: ViewerPhoto[] = [
    ...page.pictures.map((picture, i) => ({
      picture,
      label: i === 0 ? 'front' : `photo ${String(i + 1)}`,
      wip: false,
    })),
    ...page.timeline.flatMap((s) =>
      s.pictures.map((picture) => ({ picture, label: 'work in progress', wip: true })),
    ),
  ];
  let wipIndex = page.pictures.length;
  const steps = page.timeline.flatMap((s) => {
    const text = stepText(s, page);
    if (text === null) return [];
    const withheld = s.kind === 'withheld';
    const chips = s.pictures.map((picture) => ({ picture, index: wipIndex++ }));
    return [
      {
        date: date(s.occurredAt),
        ...text,
        dot: withheld ? 'var(--text-3)' : 'var(--trust)',
        ring: withheld ? 'var(--text-3)' : 'var(--trust)',
        chips,
        videos: s.videos,
      },
    ];
  });
  if (!sold) {
    if (page.heldAt === 'maker') {
      steps.push({
        date: 'Now',
        t: 'Still with its maker',
        n: `Finished, and waiting in ${maker?.village ?? 'its village'}. Once ordered, it comes to our hub to be checked, then on to you, all within 7 days.`,
        dot: 'var(--sunken)',
        ring: 'var(--trust)',
        chips: [],
        videos: undefined,
      });
    }
    if (reserved) {
      steps.push({
        date: 'Now',
        t: 'Held in another buyer’s bag',
        n: 'For up to 15 minutes. If they don’t check out, it comes back.',
        dot: 'var(--sunken)',
        ring: 'var(--hallmark)',
        chips: [],
        videos: undefined,
      });
    }
    steps.push({
      date: 'Next',
      t: 'Its new home',
      n: 'When it is dispatched to its buyer, the date is added here, and the tag carries the whole record with it.',
      dot: 'var(--sunken)',
      ring: 'var(--action)',
      chips: [],
      videos: undefined,
    });
  }
  const [lead, ...rest] = page.description.paragraphs;
  const facts = [
    ...(card.craft === null ? [] : [{ k: 'Craft', v: card.craft.name, href: craftHref }]),
    ...(page.category === null
      ? []
      : [{ k: 'Category', v: page.category.name, href: `/categories/${page.category.slug}` }]),
    ...(page.sizeMm === null ? [] : [{ k: 'Size, L × W × H', v: size(page.sizeMm) }]),
    ...(page.weightG === null ? [] : [{ k: 'Weight', v: grams(page.weightG) }]),
    ...(code === null ? [] : [{ k: 'Tag code', v: code, href: verifyHref }]),
    {
      k: 'Where it is',
      v: sold
        ? 'With its new owner'
        : page.heldAt === 'hub'
          ? 'At the Kalakar hub'
          : 'With its maker',
    },
  ];
  const rails = [
    ...(maker !== null && page.byMaker.length > 0
      ? [
          {
            title: `More by ${firstName(maker.name)}`,
            href: `/makers/${maker.artisan}`,
            link: `${firstName(maker.name)}’s profile`,
            cards: page.byMaker,
          },
        ]
      : []),
    ...(card.craft !== null && page.inCraft.length > 0
      ? [
          {
            title: `More ${card.craft.name}`,
            href: craftHref,
            link: `About ${card.craft.name}`,
            cards: page.inCraft,
          },
        ]
      : []),
  ];

  return (
    <Reveal
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        color: 'var(--text)',
        fontFamily: 'var(--font-body)',
      }}
    >
      <div
        data-screen-label="Product"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(16px,2.4vw,28px) var(--gutter) 0',
        }}
      >
        <nav
          aria-label="Breadcrumb"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            marginBottom: 'clamp(16px,2.4vw,28px)',
            font: '400 12.5px/1.4 var(--font-body)',
            color: 'var(--text-3)',
          }}
        >
          <Link href="/crafts" style={{ color: 'var(--text-3)' }}>
            Crafts
          </Link>
          <span>/</span>
          <Link href={craftHref} style={{ color: 'var(--text-3)' }}>
            {craftName}
          </Link>
          <span>/</span>
          <span style={{ color: 'var(--text)' }}>{card.title}</span>
        </nav>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'clamp(28px,5vw,80px)',
            alignItems: 'flex-start',
          }}
        >
          <ProductPhotos title={card.title} badge={badgeOf(card)} sold={sold} photos={photos} />
          <aside
            style={{
              flex: '1 1 360px',
              maxWidth: '480px',
              minWidth: '0',
              position: 'sticky',
              top: '104px',
              display: 'flex',
              flexDirection: 'column',
              gap: '22px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <Link href={craftHref} style={{ alignSelf: 'flex-start', ...label('var(--brand)') }}>
                {craftName}
              </Link>
              <h1
                style={{
                  margin: '0',
                  font: '500 clamp(34px,3.6vw,52px)/1.02 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                  letterSpacing: '-.015em',
                  textWrap: 'balance',
                }}
              >
                {card.title}
              </h1>
              {maker !== null ? (
                <Link
                  href={`/makers/${maker.artisan}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    color: 'var(--text)',
                  }}
                >
                  <span
                    style={{
                      position: 'relative',
                      width: '34px',
                      height: '34px',
                      flex: 'none',
                      borderRadius: '50%',
                      overflow: 'hidden',
                      background: PORTRAIT,
                    }}
                  >
                    {maker.portrait !== null && (
                      <Photo picture={maker.portrait} wanted={80} alt="" ground={PORTRAIT} />
                    )}
                  </span>
                  <span style={{ font: '400 14.5px/1.3 var(--font-body)' }}>
                    by{' '}
                    <span style={{ borderBottom: '1px solid var(--line-strong)' }}>
                      {maker.name}
                    </span>
                    {maker.village === null ? '' : ` · ${maker.village}`}
                  </span>
                </Link>
              ) : (
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    font: '400 italic 14.5px/1.3 var(--font-body)',
                    color: 'var(--text-3)',
                  }}
                >
                  <span
                    style={{
                      width: '34px',
                      height: '34px',
                      flex: 'none',
                      boxSizing: 'border-box',
                      borderRadius: '50%',
                      border: '1px dashed var(--line-strong)',
                    }}
                  />
                  Maker not shown, at their request
                </span>
              )}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
                padding: '18px 0',
                borderTop: '1px solid var(--line)',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span
                style={{
                  font: '500 32px/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                  color: sold ? 'var(--text-3)' : 'var(--text)',
                }}
              >
                {card.priceRupees === null ? '' : priceLine({ ...card, availability: 'available' })}
              </span>
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  font: '500 11px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                }}
              >
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    background: sold
                      ? 'var(--text-3)'
                      : reserved
                        ? 'var(--hallmark)'
                        : 'var(--trust)',
                  }}
                />
                {sold
                  ? 'Found a home'
                  : lapsed
                    ? 'Unavailable'
                    : reserved
                      ? 'Reserved'
                      : 'Available'}
              </span>
            </div>
            {!sold && !reserved && confidence !== null && (
              <p style={{ font: '400 14px/1.5 var(--font-body)', color: 'var(--text-2)' }}>
                {lapsed
                  ? 'We need to confirm this piece is still available.'
                  : `Availability confidence is ${confidence} (sample estimate).`}
              </p>
            )}
            {!sold && !lapsed && (
              <BuyArea
                listing={card.listing}
                reservedNow={reserved}
                shortlist={<ShortlistSquare card={card} />}
                reservedPanel={
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                      padding: '18px',
                      background: 'var(--surface)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <span style={{ font: '500 15px/1.4 var(--font-body)' }}>
                      Someone has this piece in their bag.
                    </span>
                    <span
                      style={{
                        font: '400 14px/1.6 var(--font-body)',
                        color: 'var(--text-2)',
                        textWrap: 'pretty',
                      }}
                    >
                      They have up to 15 minutes to check out. If they don’t, it comes straight back
                      here.
                    </span>
                    <ShortlistWide card={card} />
                  </div>
                }
              />
            )}
            {sold && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  padding: '18px',
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                }}
              >
                <span style={{ font: '500 15px/1.4 var(--font-body)' }}>
                  Found a home on {date(card.soldAt)}.
                </span>
                <span
                  style={{
                    font: '400 14px/1.6 var(--font-body)',
                    color: 'var(--text-2)',
                    textWrap: 'pretty',
                  }}
                >
                  Its page stays here with its whole story.{' '}
                  {maker === null
                    ? 'Its maker is already at work on the next one.'
                    : `${firstName(maker.name)} is already at work on the next one.`}
                </span>
                <a
                  href="#more"
                  style={{
                    minHeight: '52px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid var(--text)',
                    color: 'var(--text)',
                    font: '500 12px/1 var(--font-body)',
                    letterSpacing: 'var(--track-label)',
                    textTransform: 'uppercase',
                  }}
                >
                  See pieces like this
                </a>
              </div>
            )}
            {!sold && (
              <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    flex: 'none',
                    marginTop: '6px',
                    borderRadius: '50%',
                    background: 'var(--trust)',
                  }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <span style={{ font: '500 14.5px/1.4 var(--font-body)' }}>
                    {page.heldAt === 'hub' ? 'At the Kalakar hub' : 'Still with its maker'}
                  </span>
                  <span style={{ font: '400 13.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
                    {page.heldAt === 'hub'
                      ? 'Checked and ready. Dispatched within 24–48 hours of your order.'
                      : 'Dispatched within 7 days. It visits our hub to be checked on the way to you.'}
                  </span>
                </div>
              </div>
            )}
            {code !== null && (
              <Link
                href={verifyHref}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '14px',
                  padding: '16px 18px',
                  background: 'var(--trust-bg)',
                  border: '1px solid var(--trust-line)',
                  color: 'var(--trust)',
                }}
                className="verified-card"
              >
                <Seal
                  small
                  ink="#6A1525"
                  ground="#F5F0E7"
                  style={{ width: '34px', height: '34px', flex: 'none' }}
                />
                <span
                  style={{
                    flex: '1',
                    minWidth: '0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                  }}
                >
                  <span style={{ font: '500 14px/1.2 var(--font-body)' }}>Verified piece</span>
                  <span style={{ font: '400 13px/1 var(--font-code)', letterSpacing: '.06em' }}>
                    {code}
                  </span>
                </span>
                <span style={{ font: '500 13px/1 var(--font-body)', whiteSpace: 'nowrap' }}>
                  Check the tag →
                </span>
              </Link>
            )}
          </aside>
        </div>
      </div>

      <Recordings title="A closer look" videos={page.videos} />
      <section
        data-screen-label="About this piece"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(64px,8vw,120px) var(--gutter) clamp(48px,6vw,88px)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(36px,6vw,96px)',
        }}
      >
        <div
          data-reveal=""
          style={{
            flex: '1.4 1 460px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '22px',
          }}
        >
          <span style={label('var(--brand)')}>About this piece</span>
          {lead !== undefined && (
            <p
              style={{
                margin: '0',
                font: '400 clamp(22px,2.2vw,30px)/1.3 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                textWrap: 'pretty',
              }}
            >
              {lead}
            </p>
          )}
          {rest.map((t) => (
            <p
              key={t}
              style={{
                margin: '0',
                maxWidth: 'var(--read-max)',
                font: '400 16px/1.7 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              {t}
            </p>
          ))}
          {page.description.items.length > 0 && (
            <ul
              style={{
                margin: '6px 0 0',
                padding: '0',
                listStyle: 'none',
                display: 'flex',
                flexDirection: 'column',
                borderTop: '1px solid var(--line)',
              }}
            >
              {page.description.items.map((t) => (
                <li
                  key={t}
                  style={{
                    display: 'flex',
                    gap: '14px',
                    padding: '13px 0',
                    borderBottom: '1px solid var(--line)',
                    font: '400 15px/1.5 var(--font-body)',
                  }}
                >
                  <span style={{ color: 'var(--brand)' }}>—</span>
                  {t}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div
          data-reveal=""
          data-delay="1"
          style={{
            flex: '1 1 300px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            borderTop: '1px solid var(--text)',
            alignSelf: 'flex-start',
          }}
        >
          {facts.map((f) => (
            <div
              key={f.k}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '16px',
                padding: '14px 0',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span
                style={{
                  font: '500 11px/1.5 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  color: 'var(--text-3)',
                }}
              >
                {f.k}
              </span>
              {'href' in f ? (
                <Link
                  href={f.href}
                  style={{ font: '400 15px/1.5 var(--font-body)', textAlign: 'right' }}
                >
                  {f.v}
                </Link>
              ) : (
                <span style={{ font: '400 15px/1.5 var(--font-body)', textAlign: 'right' }}>
                  {f.v}
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

      <section
        id="thread"
        data-screen-label="Follow the thread"
        style={{ background: 'var(--sunken)', scrollMarginTop: '80px' }}
      >
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(64px,8vw,120px) var(--gutter)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'clamp(40px,6vw,96px)',
            alignItems: 'flex-start',
          }}
        >
          <div
            data-reveal=""
            style={{
              flex: '1 1 280px',
              maxWidth: '400px',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
            }}
          >
            <span style={label('var(--trust)')}>Provenance</span>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(36px,4.2vw,58px)/1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.015em',
              }}
            >
              Follow the thread
            </h2>
            <p
              style={{
                margin: '0',
                font: '400 16px/1.65 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              Every step this piece has taken, recorded as it happened. Anyone holding its tag sees
              exactly the same record.
            </p>
            {code !== null && (
              <Link
                href={verifyHref}
                style={{
                  alignSelf: 'flex-start',
                  whiteSpace: 'nowrap',
                  paddingBottom: '4px',
                  borderBottom: '1px solid currentColor',
                  font: '500 14px/1 var(--font-body)',
                }}
              >
                Verify {code} →
              </Link>
            )}
          </div>
          <ol
            style={{
              flex: '2 1 460px',
              minWidth: '0',
              margin: '0',
              padding: '0',
              listStyle: 'none',
              position: 'relative',
            }}
          >
            <div
              data-reveal="line"
              style={{
                position: 'absolute',
                left: 'calc(clamp(72px,9vw,112px) + 30px)',
                top: '10px',
                bottom: '46px',
                width: '1.5px',
                background: 'var(--trust)',
                transformOrigin: 'top',
              }}
            />
            {steps.map((s, i) => (
              <li
                key={`${s.t}-${String(i)}`}
                data-reveal=""
                style={{
                  position: 'relative',
                  display: 'grid',
                  gridTemplateColumns: 'clamp(72px,9vw,112px) 28px minmax(0,1fr)',
                  columnGap: '16px',
                  paddingBottom: '40px',
                }}
              >
                <span
                  style={{
                    paddingTop: '3px',
                    textAlign: 'right',
                    font: '400 12px/1.5 var(--font-code)',
                    color: 'var(--text-3)',
                  }}
                >
                  {s.date}
                </span>
                <span
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    justifySelf: 'center',
                    width: '13px',
                    height: '13px',
                    marginTop: '5px',
                    boxSizing: 'border-box',
                    borderRadius: '50%',
                    background: s.dot,
                    border: `1.5px solid ${s.ring}`,
                    boxShadow: '0 0 0 5px var(--sunken)',
                  }}
                />
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: '7px', minWidth: '0' }}
                >
                  <span
                    style={{
                      font: '500 clamp(19px,1.6vw,23px)/1.25 var(--font-display)',
                      fontVariationSettings: 'var(--display-axes)',
                    }}
                  >
                    {s.t}
                  </span>
                  {s.n !== '' && (
                    <span
                      style={{
                        maxWidth: '520px',
                        font: '400 14.5px/1.6 var(--font-body)',
                        color: 'var(--text-2)',
                        textWrap: 'pretty',
                      }}
                    >
                      {s.n}
                    </span>
                  )}
                  {s.chips.length > 0 && (
                    <div
                      style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '8px' }}
                    >
                      {s.chips.map((c) => (
                        <WipChip key={c.picture.asset} picture={c.picture} index={c.index} />
                      ))}
                    </div>
                  )}
                </div>
                <Recordings title="Work in progress" videos={s.videos} inline />
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section
        data-screen-label="The maker"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(64px,8vw,120px) var(--gutter) clamp(40px,5vw,72px)',
        }}
      >
        {maker !== null ? (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 'clamp(32px,5vw,80px)',
              alignItems: 'center',
            }}
          >
            <div
              data-reveal=""
              style={{
                flex: '1 1 280px',
                maxWidth: '440px',
                position: 'relative',
                aspectRatio: '4/5',
                overflow: 'hidden',
              }}
            >
              <Photo
                picture={maker.portrait}
                wanted={880}
                alt={maker.name}
                ground={PORTRAIT}
                caption={`portrait · ${maker.name}, shown with consent`}
                captionInk="var(--ink-700)"
              />
            </div>
            <div
              data-reveal=""
              data-delay="1"
              style={{
                flex: '1.2 1 360px',
                minWidth: '0',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
              }}
            >
              <span style={label('var(--brand)')}>The maker</span>
              <h2
                style={{
                  margin: '0',
                  font: '500 clamp(36px,4.2vw,58px)/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                  letterSpacing: '-.015em',
                }}
              >
                {maker.name}
              </h2>
              <span
                style={{
                  font: '400 13px/1 var(--font-code)',
                  letterSpacing: '.06em',
                  color: 'var(--text-3)',
                }}
              >
                {[maker.village, craftName].filter((x) => x !== null && x !== '').join(' · ')}
              </span>
              {maker.story.paragraphs[0] !== undefined && (
                <p
                  style={{
                    margin: '0',
                    maxWidth: 'var(--read-max)',
                    font: '400 16px/1.7 var(--font-body)',
                    color: 'var(--text-2)',
                    textWrap: 'pretty',
                  }}
                >
                  {maker.story.paragraphs[0]}
                </p>
              )}
              <Link
                href={`/makers/${maker.artisan}`}
                style={{
                  alignSelf: 'flex-start',
                  whiteSpace: 'nowrap',
                  paddingBottom: '4px',
                  borderBottom: '1px solid currentColor',
                  font: '500 14px/1 var(--font-body)',
                }}
              >
                Read {firstName(maker.name)}’s story →
              </Link>
            </div>
          </div>
        ) : (
          <div
            data-reveal=""
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '24px 48px',
              alignItems: 'center',
              padding: 'clamp(28px,4vw,48px)',
              border: '1px solid var(--line)',
            }}
          >
            <div
              style={{
                width: '96px',
                height: '120px',
                flex: 'none',
                boxSizing: 'border-box',
                border: '1px dashed var(--line-strong)',
              }}
            />
            <div
              style={{ flex: '1 1 360px', display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <span style={label('var(--text-3)')}>The maker</span>
              <h2
                style={{
                  margin: '0',
                  font: '500 clamp(28px,3vw,38px)/1.1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Maker not shown
              </h2>
              <p
                style={{
                  margin: '0',
                  maxWidth: 'var(--read-max)',
                  font: '400 16px/1.7 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                This piece’s maker has asked not to be shown, so their name, story and portrait are
                private. When it was made, how it travelled and how it was checked are all still on
                the record above.
              </p>
            </div>
          </div>
        )}
      </section>

      {page.care.items.length > 0 && (
        <section
          data-screen-label="Care"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: 'clamp(24px,3vw,48px) var(--gutter) clamp(48px,6vw,88px)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 'clamp(28px,5vw,80px)',
              paddingTop: 'clamp(40px,5vw,64px)',
              borderTop: '1px solid var(--line)',
            }}
          >
            <div
              data-reveal=""
              style={{
                flex: '1 1 260px',
                maxWidth: '380px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              <span style={label('var(--text-3)')}>Care</span>
              <h3
                style={{
                  margin: '0',
                  font: '500 clamp(26px,2.6vw,34px)/1.1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Looking after {craftName}
              </h3>
              <Link
                href={craftHref}
                style={{
                  alignSelf: 'flex-start',
                  whiteSpace: 'nowrap',
                  font: '500 14px/1 var(--font-body)',
                }}
              >
                About the craft →
              </Link>
            </div>
            <ol
              data-reveal=""
              data-delay="1"
              style={{
                flex: '2 1 420px',
                minWidth: '0',
                margin: '0',
                padding: '0',
                listStyle: 'none',
                borderTop: '1px solid var(--line)',
              }}
            >
              {page.care.items.map((t, i) => (
                <li
                  key={t}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '44px minmax(0,1fr)',
                    padding: '16px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span style={{ font: '400 12px/1.6 var(--font-code)', color: 'var(--text-3)' }}>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span style={{ font: '400 15.5px/1.6 var(--font-body)' }}>{t}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      {rails.length > 0 && (
        <section
          id="more"
          data-screen-label="More pieces"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: '0 var(--gutter) clamp(80px,10vw,144px)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'clamp(56px,7vw,96px)',
            scrollMarginTop: '90px',
          }}
        >
          {rails.map((r) => (
            <div
              key={r.title}
              style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(24px,3vw,36px)' }}
            >
              <div
                data-reveal=""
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
                    font: '500 clamp(28px,3vw,40px)/1.05 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                  }}
                >
                  {r.title}
                </h2>
                <Link
                  href={r.href}
                  style={{ whiteSpace: 'nowrap', font: '500 14px/1 var(--font-body)' }}
                >
                  {r.link} →
                </Link>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(150px,21vw,280px),1fr))',
                  gap: 'clamp(28px,3vw,44px) clamp(14px,2vw,28px)',
                }}
              >
                {r.cards.map((c, i) => (
                  <div key={c.listing} data-reveal="" data-delay={i}>
                    <PieceCard p={c} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </Reveal>
  );
}
