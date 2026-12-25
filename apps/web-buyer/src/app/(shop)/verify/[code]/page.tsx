import { Recordings } from '../../../../components/recordings';
import type { BuyerTimelineStep } from '@kalakar/contracts/buyer';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Seal } from '../../../../components/brand';
import { Photo } from '../../../../components/picture';
import { Reveal } from '../../../../components/reveal';
import { Certificate, VerifyForm } from '../../../../components/verify-form';
import { read, readOrNull } from '../../../../lib/api';
import { code as grouped, date, grams, norm, size } from '../../../../lib/format';

export const metadata: Metadata = { title: 'Verify a tag' };

interface Props {
  params: Promise<{ code: string }>;
}
const PORTRAIT = 'linear-gradient(160deg,#CDBDA6,#A99377)';
const label = {
  font: '500 10.5px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text-3)',
} as const;

function stepOf(step: BuyerTimelineStep, gi: string | undefined): { t: string; n: string } | null {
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
        n: gi === undefined ? '' : `Matches the ${gi} registration.`,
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

/** Verify.dc.html's result (README §8, 08): a certificate, or the entry page with what went wrong. */
export default async function VerifyResult({ params }: Props) {
  const raw = (await params).code;
  // A stray % in an address is read as it is, never as an error page.
  let typed: string;
  try {
    typed = decodeURIComponent(raw).slice(0, 40);
  } catch {
    typed = raw.slice(0, 40);
  }
  const [result, home] = await Promise.all([
    read('verify', { code: typed }),
    readOrNull('home', {}),
  ]);
  if (result.kind !== 'found') {
    return (
      <VerifyForm initial={norm(typed)} problem={result.kind} sample={home?.sampleCode ?? null} />
    );
  }
  const { card, maker } = result;
  const code = grouped(result.verificationRef);
  const pieceHref = card === null ? null : `/pieces/${card.slug}`;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const steps = result.timeline.flatMap((s) => {
    const text = stepOf(s, result.gi[0]?.giName);
    return text === null
      ? []
      : [
          {
            date: date(s.occurredAt),
            ...text,
            videos: s.videos,
            dot: s.kind === 'withheld' ? 'var(--text-3)' : 'var(--trust)',
          },
        ];
  });
  const status =
    card === null
      ? ''
      : card.availability === 'sold'
        ? 'Found a home'
        : card.availability === 'reserved'
          ? 'Reserved'
          : result.heldAt === 'hub'
            ? 'At the Kalakar hub'
            : 'With its maker';
  return (
    <Reveal>
      <section
        data-screen-label="Verify · result"
        style={{
          maxWidth: '1080px',
          margin: '0 auto',
          padding: 'clamp(32px,5vw,72px) var(--gutter) clamp(72px,9vw,128px)',
          display: 'flex',
          flexDirection: 'column',
          gap: '22px',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <Link
            href="/verify"
            style={{ font: '500 13.5px/1 var(--font-body)', whiteSpace: 'nowrap' }}
          >
            ← Check another code
          </Link>
          <span
            style={{
              font: '400 12px/1 var(--font-code)',
              letterSpacing: '.06em',
              color: 'var(--text-3)',
            }}
          >
            Checked {date(today)}
          </span>
        </div>
        <Certificate>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px',
              padding: '22px clamp(20px,4vw,44px)',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span
                style={{
                  font: '500 11px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  color: 'var(--trust)',
                }}
              >
                Certificate of provenance
              </span>
              <span
                style={{
                  font: '400 clamp(17px,1.6vw,20px)/1 var(--font-code)',
                  letterSpacing: '.12em',
                }}
              >
                {code}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '9px 14px',
                  background: 'var(--trust)',
                  color: 'var(--on-trust)',
                  font: '500 11.5px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                }}
              >
                <span style={{ font: '600 13px/1 system-ui,sans-serif' }}>✓</span>Verified
              </span>
              <div data-stamp="" style={{ width: '68px', height: '68px' }}>
                <Seal ink="#6A1525" ground="#F5F0E7" style={{ width: '68px', height: '68px' }} />
              </div>
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 'clamp(24px,4vw,56px)',
              padding: 'clamp(24px,4vw,44px)',
            }}
          >
            {card !== null && pieceHref !== null && (
              <Link
                href={pieceHref}
                aria-label={card.title}
                style={{
                  flex: '1 1 240px',
                  maxWidth: '340px',
                  position: 'relative',
                  display: 'block',
                  aspectRatio: '4/5',
                  overflow: 'hidden',
                }}
              >
                <Photo
                  picture={card.picture}
                  wanted={700}
                  alt={card.title}
                  caption={`photo · ${card.title.toLowerCase()}`}
                />
              </Link>
            )}
            <div
              style={{
                flex: '1.4 1 340px',
                minWidth: '0',
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
              }}
            >
              {result.craft !== null && (
                <Link
                  href={`/crafts/${result.craft.slug}`}
                  style={{
                    alignSelf: 'flex-start',
                    font: '500 11px/1 var(--font-body)',
                    letterSpacing: 'var(--track-label)',
                    textTransform: 'uppercase',
                    color: 'var(--brand)',
                  }}
                >
                  {result.craft.name}
                </Link>
              )}
              {card !== null && (
                <h1
                  style={{
                    margin: '0',
                    font: '500 clamp(32px,3.6vw,50px)/1.02 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                    letterSpacing: '-.015em',
                    textWrap: 'balance',
                  }}
                >
                  {card.title}
                </h1>
              )}
              {maker !== null ? (
                <Link
                  href={`/makers/${maker.artisan}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '14px 0',
                    borderTop: '1px solid var(--line)',
                    borderBottom: '1px solid var(--line)',
                    color: 'var(--text)',
                  }}
                >
                  <span
                    style={{
                      width: '44px',
                      height: '44px',
                      flex: 'none',
                      borderRadius: '50%',
                      background: PORTRAIT,
                    }}
                  />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ ...label, fontSize: '11px' }}>Made by</span>
                    <span
                      style={{
                        font: '500 18px/1.2 var(--font-display)',
                        fontVariationSettings: 'var(--display-axes)',
                      }}
                    >
                      {maker.village === null ? maker.name : `${maker.name} · ${maker.village}`}
                    </span>
                  </span>
                </Link>
              ) : result.makerWithheld ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '14px 0',
                    borderTop: '1px solid var(--line)',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span
                    style={{
                      width: '44px',
                      height: '44px',
                      flex: 'none',
                      boxSizing: 'border-box',
                      borderRadius: '50%',
                      border: '1px dashed var(--line-strong)',
                    }}
                  />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ ...label, fontSize: '11px' }}>Made by</span>
                    <span
                      style={{
                        font: '400 italic 15px/1.4 var(--font-body)',
                        color: 'var(--text-2)',
                      }}
                    >
                      Maker’s identity withheld at their request. The record below is still
                      complete.
                    </span>
                  </span>
                </div>
              ) : null}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))',
                  gap: '14px',
                }}
              >
                {result.sizeMm !== null && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                    <span style={label}>Size</span>
                    <span style={{ font: '400 14px/1.4 var(--font-body)' }}>
                      {size(result.sizeMm)}
                    </span>
                  </div>
                )}
                {result.weightG !== null && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                    <span style={label}>Weight</span>
                    <span style={{ font: '400 14px/1.4 var(--font-body)' }}>
                      {grams(result.weightG)}
                    </span>
                  </div>
                )}
                {status !== '' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                    <span style={label}>Status</span>
                    <span style={{ font: '400 14px/1.4 var(--font-body)' }}>{status}</span>
                  </div>
                )}
              </div>
              {pieceHref !== null && (
                <Link
                  href={pieceHref}
                  style={{
                    alignSelf: 'flex-start',
                    marginTop: '4px',
                    whiteSpace: 'nowrap',
                    paddingBottom: '4px',
                    borderBottom: '1px solid currentColor',
                    font: '500 14px/1 var(--font-body)',
                  }}
                >
                  See the piece →
                </Link>
              )}
            </div>
          </div>
          {steps.length > 0 && (
            <div style={{ padding: 'clamp(24px,4vw,44px)', paddingTop: '0' }}>
              <div
                style={{ paddingTop: 'clamp(24px,3vw,36px)', borderTop: '1px solid var(--line)' }}
              >
                <span
                  style={{
                    display: 'block',
                    marginBottom: '24px',
                    font: '500 11px/1 var(--font-body)',
                    letterSpacing: 'var(--track-label)',
                    textTransform: 'uppercase',
                    color: 'var(--trust)',
                  }}
                >
                  Its public record
                </span>
                <ol style={{ margin: '0', padding: '0', listStyle: 'none', position: 'relative' }}>
                  <div
                    data-reveal="line"
                    style={{
                      position: 'absolute',
                      left: 'calc(clamp(72px,9vw,112px) + 30px)',
                      top: '10px',
                      bottom: '36px',
                      width: '1.5px',
                      background: 'var(--trust)',
                      transformOrigin: 'top',
                    }}
                  />
                  {steps.map((s, i) => (
                    <li
                      key={`${s.t}-${String(i)}`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'clamp(72px,9vw,112px) 28px minmax(0,1fr)',
                        columnGap: '16px',
                        paddingBottom: '30px',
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
                          borderRadius: '50%',
                          background: s.dot,
                          boxShadow: '0 0 0 5px var(--surface)',
                        }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        <span
                          style={{
                            font: '500 19px/1.25 var(--font-display)',
                            fontVariationSettings: 'var(--display-axes)',
                          }}
                        >
                          {s.t}
                        </span>
                        {s.n !== '' && (
                          <span
                            style={{
                              font: '400 14px/1.55 var(--font-body)',
                              color: 'var(--text-2)',
                            }}
                          >
                            {s.n}
                          </span>
                        )}
                      </div>
                      <Recordings title="Work in progress" videos={s.videos} inline />
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '18px clamp(20px,4vw,44px)',
              background: 'var(--trust-bg)',
              borderTop: '1px solid var(--trust-line)',
              font: '400 13px/1.5 var(--font-body)',
              color: 'var(--trust)',
            }}
          >
            <span>
              Kept by Kalakar. This record grows as the piece travels; scan again any time.
            </span>
            <span style={{ fontFamily: 'var(--font-code)' }}>{code}</span>
          </div>
        </Certificate>
      </section>
    </Reveal>
  );
}
