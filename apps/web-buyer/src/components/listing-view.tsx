'use client';

import type { BuyerListingPage } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { firstName } from '../lib/format';
import { PieceCard } from './piece-card';
import { Photo } from './picture';

export interface ListingCopy {
  readonly eyebrow: string;
  readonly heading: string;
  readonly line: string | null;
  readonly sortNote: string;
  readonly emptyTitle: string;
  readonly emptyLine: string;
  readonly emptyLinks: readonly { readonly label: string; readonly href: string }[];
}

interface Filters {
  readonly craft?: string;
  readonly category?: string;
  readonly maker?: string;
}

const PORTRAIT = 'linear-gradient(160deg,#CDBDA6,#A99377)';

/**
 * Listing.dc.html, one quiet-grid template for category, collection, search and Found a home
 * (README §8, 03–06). Search's filters go into the address, so the BFF filters (craft, category,
 * maker; never price); matching makers come first.
 */
export function ListingView({
  page,
  copy,
  query = '',
  filters = {},
}: {
  page: BuyerListingPage;
  copy: ListingCopy;
  query?: string;
  filters?: Filters;
}) {
  const router = useRouter();
  const path = usePathname();
  const isSearch = page.kind === 'search';
  const [q, setQ] = useState(query);
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const check = () => {
      setMobile(window.innerWidth < 960);
    };
    check();
    window.addEventListener('resize', check);
    return () => {
      window.removeEventListener('resize', check);
    };
  }, []);
  useEffect(() => {
    if (open && mobile) {
      document.body.style.overflow = 'hidden';
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        sheet.current?.animate(
          [
            { transform: 'translateY(40px)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          {
            duration: 480,
            easing: 'cubic-bezier(.16,1,.3,1)',
          },
        );
      }
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open, mobile]);

  const go = (next: Filters, words = query) => {
    const params = new URLSearchParams();
    if (words.trim() !== '') params.set('q', words.trim());
    for (const [k, v] of Object.entries(next))
      if (typeof v === 'string' && v !== '') params.set(k, v);
    router.push(`${path}${params.size === 0 ? '' : `?${params.toString()}`}`);
  };
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    go({}, q);
  };
  const opt = (key: keyof Filters, id: string, name: string) => {
    const on = filters[key] === id;
    return {
      name,
      on,
      bg: on ? 'var(--text)' : 'transparent',
      color: on ? 'var(--bg)' : 'var(--text)',
      border: on ? 'var(--text)' : 'var(--line-strong)',
      pick: () => {
        go({ ...filters, [key]: on ? undefined : id });
      },
    };
  };
  const groups = [
    { name: 'Craft', opts: page.filters.crafts.map((c) => opt('craft', c.slug, c.name)) },
    { name: 'Category', opts: page.filters.categories.map((c) => opt('category', c.slug, c.name)) },
    { name: 'Maker', opts: page.filters.makers.map((m) => opt('maker', m.artisan, m.name)) },
  ].filter((g) => g.opts.length > 0);
  const chips = [
    ...(filters.craft === undefined
      ? []
      : [
          {
            key: 'craft' as const,
            label: page.filters.crafts.find((c) => c.slug === filters.craft)?.name ?? filters.craft,
          },
        ]),
    ...(filters.category === undefined
      ? []
      : [
          {
            key: 'category' as const,
            label:
              page.filters.categories.find((c) => c.slug === filters.category)?.name ??
              filters.category,
          },
        ]),
    ...(filters.maker === undefined
      ? []
      : [
          {
            key: 'maker' as const,
            label: page.filters.makers.find((m) => m.artisan === filters.maker)?.name ?? '',
          },
        ]),
  ];
  const hasFilters = chips.length > 0;
  const n = page.pieces.length;
  const filteredOut = n === 0 && hasFilters;
  const isEmpty = n === 0 && (page.makers.length === 0 || hasFilters);
  const showToolbar = isSearch && (n > 0 || hasFilters);
  const countShort = n === 1 ? '1 piece' : `${String(n)} pieces`;
  const clear = () => {
    go({});
  };
  const banner = page.kind === 'collection' ? (page.pieces[0]?.picture ?? null) : null;

  const option = (o: (typeof groups)[number]['opts'][number], size: 'panel' | 'sheet') => (
    <button
      key={o.name}
      type="button"
      onClick={o.pick}
      aria-pressed={o.on}
      style={{
        minHeight: size === 'panel' ? '36px' : '42px',
        padding: size === 'panel' ? '0 14px' : '0 16px',
        border: `1px solid ${o.border}`,
        borderRadius: 'var(--radius-pill)',
        background: o.bg,
        color: o.color,
        font: `400 ${size === 'panel' ? '13.5px' : '14.5px'}/1 var(--font-body)`,
        whiteSpace: 'nowrap',
      }}
    >
      {o.name}
    </button>
  );

  return (
    <div
      data-screen-label={copy.eyebrow}
      style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-body)' }}
    >
      <section
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(24px,5vw,88px) var(--gutter) clamp(20px,3vw,44px)',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '20px 40px',
          }}
        >
          <div
            style={{
              flex: '1 1 520px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: 'clamp(12px,1.6vw,18px)',
              maxWidth: '860px',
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
              {copy.eyebrow}
            </span>
            {isSearch ? (
              <>
                <form
                  onSubmit={submit}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '16px',
                    borderBottom: '1.5px solid var(--text)',
                  }}
                >
                  <input
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                    }}
                    placeholder="Search pieces, crafts and makers"
                    aria-label="Search"
                    style={{
                      flex: '1',
                      minWidth: '0',
                      border: '0',
                      background: 'none',
                      outline: 'none',
                      padding: '4px 0 12px',
                      font: '500 clamp(32px,4.4vw,64px)/1.05 var(--font-display)',
                      fontVariationSettings: 'var(--display-axes)',
                      letterSpacing: '-.015em',
                      color: 'var(--text)',
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      flex: 'none',
                      padding: '12px 0',
                      border: '0',
                      background: 'none',
                      font: '500 12px/1 var(--font-body)',
                      letterSpacing: 'var(--track-label)',
                      textTransform: 'uppercase',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Search →
                  </button>
                </form>
                <span
                  style={{
                    font: '400 11.5px/1.4 var(--font-code)',
                    letterSpacing: '.06em',
                    color: 'var(--text-3)',
                  }}
                >
                  {copy.sortNote}
                </span>
              </>
            ) : (
              <>
                <h1
                  style={{
                    margin: '0',
                    font: '500 clamp(44px,6.4vw,96px)/.98 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                    letterSpacing: '-.02em',
                    textWrap: 'balance',
                  }}
                >
                  {copy.heading}
                </h1>
                {copy.line !== null && (
                  <p
                    style={{
                      margin: '0',
                      maxWidth: '600px',
                      font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
                      color: 'var(--text-2)',
                      textWrap: 'pretty',
                    }}
                  >
                    {copy.line}
                  </p>
                )}
              </>
            )}
          </div>
          {!isSearch && (
            <span
              style={{
                font: '400 11.5px/1.4 var(--font-code)',
                letterSpacing: '.06em',
                color: 'var(--text-3)',
              }}
            >
              {copy.sortNote}
            </span>
          )}
        </div>
      </section>

      {page.kind === 'collection' && n > 0 && (
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: '0 var(--gutter) clamp(40px,5vw,72px)',
          }}
        >
          <div
            data-reveal=""
            style={{
              position: 'relative',
              width: '100%',
              height: 'clamp(220px,34vw,520px)',
              overflow: 'hidden',
            }}
          >
            <Photo
              picture={banner}
              wanted={1600}
              alt=""
              ground="linear-gradient(160deg,#E9DFCF,#D8C9B1)"
              caption="photo · the collection, styled together"
            />
          </div>
        </div>
      )}

      {page.makers.length > 0 && (
        <section
          aria-label="Matching makers"
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: '0 var(--gutter) clamp(20px,3vw,40px)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          {page.makers.map((m) => (
            <Link
              key={m.artisan}
              href={`/makers/${m.artisan}`}
              style={{
                display: 'grid',
                gridTemplateColumns: 'clamp(84px,12vw,176px) minmax(0,1fr)',
                gap: 'clamp(16px,2.6vw,40px)',
                alignItems: 'center',
                padding: 'clamp(12px,2vw,24px)',
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                color: 'var(--text)',
                transition: 'border-color var(--dur-base) var(--ease-out)',
              }}
              className="chip-hover"
            >
              <span
                style={{
                  position: 'relative',
                  display: 'block',
                  aspectRatio: '4/5',
                  overflow: 'hidden',
                }}
              >
                <Photo picture={m.portrait} wanted={360} alt={m.name} ground={PORTRAIT} />
              </span>
              <span
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'clamp(6px,1vw,12px)',
                  minWidth: '0',
                }}
              >
                <span
                  style={{
                    font: '500 10.5px/1 var(--font-body)',
                    letterSpacing: 'var(--track-label)',
                    textTransform: 'uppercase',
                    color: 'var(--brand)',
                  }}
                >
                  Maker
                </span>
                <span
                  style={{
                    font: '500 clamp(24px,3.2vw,48px)/1.02 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                    letterSpacing: '-.01em',
                  }}
                >
                  {m.name}
                </span>
                {m.village !== null && (
                  <span
                    style={{
                      font: '400 12px/1.4 var(--font-code)',
                      letterSpacing: '.05em',
                      color: 'var(--text-3)',
                    }}
                  >
                    {m.village}
                  </span>
                )}
                <span style={{ font: '500 13.5px/1.2 var(--font-body)', color: 'var(--trust)' }}>
                  See {firstName(m.name)}’s story and pieces →
                </span>
              </span>
            </Link>
          ))}
        </section>
      )}

      {showToolbar && (
        <div
          style={{
            position: 'sticky',
            top: mobile ? '63px' : '77px',
            zIndex: 30,
            background: 'var(--bg)',
          }}
        >
          <div
            style={{ maxWidth: 'var(--page-max)', margin: '0 auto', padding: '0 var(--gutter)' }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                minHeight: '58px',
                borderTop: '1px solid var(--line)',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setOpen((x) => !x);
                }}
                aria-expanded={open}
                style={{
                  flex: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  minHeight: '40px',
                  padding: '0 16px',
                  border: `1px solid ${open ? 'var(--text)' : 'var(--line-strong)'}`,
                  borderRadius: 'var(--radius-pill)',
                  background: open ? 'var(--text)' : 'transparent',
                  color: open ? 'var(--bg)' : 'var(--text)',
                  font: '500 13px/1 var(--font-body)',
                  whiteSpace: 'nowrap',
                  transition: 'background var(--dur-fast) var(--ease-out)',
                }}
              >
                Filters
                {hasFilters && (
                  <span
                    style={{
                      minWidth: '18px',
                      height: '18px',
                      padding: '0 5px',
                      boxSizing: 'border-box',
                      borderRadius: 'var(--radius-pill)',
                      background: 'var(--action)',
                      color: 'var(--on-action)',
                      font: '500 10.5px/18px var(--font-body)',
                      textAlign: 'center',
                    }}
                  >
                    {chips.length}
                  </span>
                )}
              </button>
              <div
                style={{
                  flex: '1',
                  minWidth: '0',
                  display: 'flex',
                  gap: '6px',
                  overflowX: 'auto',
                  scrollbarWidth: 'none',
                }}
              >
                {chips.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => {
                      go({ ...filters, [c.key]: undefined });
                    }}
                    aria-label={`Remove filter ${c.label}`}
                    style={{
                      flex: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      minHeight: '34px',
                      padding: '0 10px 0 12px',
                      border: '0',
                      borderRadius: 'var(--radius-pill)',
                      background: 'var(--sunken)',
                      font: '400 13px/1 var(--font-body)',
                      color: 'var(--text)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {c.label}
                    <span
                      aria-hidden="true"
                      style={{ font: '400 15px/1 var(--font-body)', color: 'var(--text-3)' }}
                    >
                      ×
                    </span>
                  </button>
                ))}
              </div>
              <span
                style={{
                  flex: 'none',
                  font: '400 11.5px/1 var(--font-code)',
                  letterSpacing: '.04em',
                  color: 'var(--text-3)',
                  whiteSpace: 'nowrap',
                }}
              >
                {countShort}
              </span>
            </div>
          </div>
          {open && !mobile && (
            <div
              style={{ maxWidth: 'var(--page-max)', margin: '0 auto', padding: '0 var(--gutter)' }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))',
                  gap: '28px',
                  padding: '24px 0 22px',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                {groups.map((g) => (
                  <div
                    key={g.name}
                    style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
                  >
                    <span
                      style={{
                        font: '500 11px/1 var(--font-body)',
                        letterSpacing: 'var(--track-label)',
                        textTransform: 'uppercase',
                        color: 'var(--text-2)',
                      }}
                    >
                      {g.name}
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {g.opts.map((o) => option(o, 'panel'))}
                    </div>
                  </div>
                ))}
              </div>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px 20px',
                  padding: '14px 0 18px',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <span style={{ font: '400 12px/1.4 var(--font-code)', color: 'var(--text-3)' }}>
                  No price filter, on purpose. Every piece is one of one.
                </span>
                <div style={{ display: 'flex', gap: '18px', alignItems: 'center' }}>
                  {hasFilters && (
                    <button
                      type="button"
                      onClick={clear}
                      style={{
                        padding: '0 0 3px',
                        border: '0',
                        borderBottom: '1px solid var(--line-strong)',
                        background: 'none',
                        font: '400 13.5px/1 var(--font-body)',
                        color: 'var(--text-2)',
                      }}
                    >
                      Clear all
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                    }}
                    style={{
                      padding: '0 0 3px',
                      border: '0',
                      borderBottom: '1px solid currentColor',
                      background: 'none',
                      font: '500 13.5px/1 var(--font-body)',
                      color: 'var(--text)',
                    }}
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <section
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(24px,3vw,40px) var(--gutter) clamp(80px,10vw,144px)',
        }}
      >
        {n > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill,minmax(clamp(150px,21vw,290px),1fr))',
              gap: 'clamp(32px,4vw,56px) clamp(14px,2vw,28px)',
            }}
          >
            {page.pieces.map((c, i) => (
              <div key={c.listing} data-reveal="" data-delay={i % 4}>
                <PieceCard p={c} />
              </div>
            ))}
          </div>
        )}
        {isEmpty && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: '18px',
              padding: 'clamp(32px,6vw,96px) 0',
            }}
          >
            <span
              style={{
                font: '500 clamp(30px,3.4vw,46px)/1.08 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                textWrap: 'balance',
              }}
            >
              {filteredOut ? 'No pieces match these filters.' : copy.emptyTitle}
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
              {filteredOut ? 'Remove one to see more.' : copy.emptyLine}
            </p>
            {filteredOut && (
              <button
                type="button"
                onClick={clear}
                style={{
                  minHeight: '48px',
                  padding: '0 22px',
                  border: '1px solid var(--text)',
                  background: 'none',
                  font: '500 12px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                }}
              >
                Clear filters
              </button>
            )}
            {!filteredOut && copy.emptyLinks.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '6px' }}>
                {copy.emptyLinks.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    style={{
                      padding: '10px 14px',
                      border: '1px solid var(--line-strong)',
                      borderRadius: 'var(--radius-pill)',
                      font: '400 14px/1 var(--font-body)',
                      color: 'var(--text)',
                    }}
                    className="chip-hover"
                  >
                    {l.label}
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {open && mobile && (
        <div
          role="dialog"
          aria-label="Filters"
          style={{
            position: 'fixed',
            inset: '0',
            zIndex: 120,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
          }}
        >
          <div
            onClick={() => {
              setOpen(false);
            }}
            style={{ position: 'absolute', inset: '0', background: 'var(--scrim)' }}
          />
          <div
            ref={sheet}
            style={{
              position: 'relative',
              maxHeight: '84vh',
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--bg)',
              borderRadius: '18px 18px 0 0',
              boxShadow: 'var(--shadow-lift)',
            }}
          >
            <div
              style={{
                flex: 'none',
                display: 'flex',
                justifyContent: 'center',
                padding: '10px 0 0',
              }}
            >
              <span
                style={{
                  width: '40px',
                  height: '4px',
                  borderRadius: '2px',
                  background: 'var(--line-strong)',
                }}
              />
            </div>
            <div
              style={{
                flex: 'none',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px var(--gutter) 14px',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span
                style={{
                  font: '500 26px/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Filters
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                }}
                style={{
                  minHeight: '44px',
                  padding: '0',
                  border: '0',
                  background: 'none',
                  font: '500 11.5px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                }}
              >
                Close
              </button>
            </div>
            <div
              style={{
                flex: '1',
                minHeight: '0',
                overflow: 'auto',
                padding: '0 var(--gutter) 16px',
              }}
            >
              {groups.map((g) => (
                <div
                  key={g.name}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    padding: '20px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span
                    style={{
                      font: '500 11px/1 var(--font-body)',
                      letterSpacing: 'var(--track-label)',
                      textTransform: 'uppercase',
                      color: 'var(--text-2)',
                    }}
                  >
                    {g.name}
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {g.opts.map((o) => option(o, 'sheet'))}
                  </div>
                </div>
              ))}
              <p
                style={{
                  margin: '0',
                  paddingTop: '16px',
                  font: '400 12px/1.5 var(--font-code)',
                  color: 'var(--text-3)',
                }}
              >
                No price filter, on purpose. Every piece is one of one.
              </p>
            </div>
            <div
              style={{
                flex: 'none',
                display: 'flex',
                gap: '10px',
                padding: '12px var(--gutter) calc(12px + env(safe-area-inset-bottom))',
                borderTop: '1px solid var(--line)',
              }}
            >
              <button
                type="button"
                onClick={clear}
                style={{
                  flex: 'none',
                  minHeight: '52px',
                  padding: '0 20px',
                  border: '1px solid var(--line-strong)',
                  background: 'none',
                  font: '500 12px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                }}
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                }}
                style={{
                  flex: '1',
                  minHeight: '52px',
                  border: '0',
                  background: 'var(--text)',
                  color: 'var(--bg)',
                  font: '500 12px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                }}
              >
                {n > 0 ? `Show ${countShort}` : 'No pieces match'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
