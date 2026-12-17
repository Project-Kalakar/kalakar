'use client';

import type { BuyerNav } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { BagLink } from './bag-link';
import { AccountLink } from './buyer-session';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { makerLine, priceLine } from '../lib/card';
import { Logo, Seal } from './brand';
import { Photo } from './picture';
import { toggleKept, useShortlist } from '../lib/shortlist';

type Menu = 'crafts' | 'cols' | 'cats' | null;
export type Active = 'crafts' | 'collections' | 'categories' | 'gifting' | '';

const navButton = {
  padding: '0',
  border: '0',
  background: 'none',
  display: 'flex',
  alignItems: 'center',
  font: '500 11.5px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text)',
  transition: 'box-shadow var(--dur-base) var(--ease-out)',
} as const;
const panel = {
  position: 'absolute',
  left: '0',
  right: '0',
  top: '100%',
  zIndex: 60,
  background: 'var(--surface)',
  borderBottom: '1px solid var(--line)',
  boxShadow: 'var(--shadow-lift)',
} as const;
const sheetLink = {
  padding: '16px 0',
  borderBottom: '1px solid var(--line)',
  font: '500 30px/1.1 var(--font-display)',
  fontVariationSettings: 'var(--display-axes)',
  color: 'var(--text)',
} as const;
const sheetToggle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  padding: '16px 0',
  border: '0',
  borderBottom: '1px solid var(--line)',
  background: 'none',
  textAlign: 'left',
  font: '500 30px/1.1 var(--font-display)',
  fontVariationSettings: 'var(--display-axes)',
} as const;

const EASE = 'cubic-bezier(.16,1,.3,1)';
const still = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Site Header.dc.html: desktop from 960 px (mega-menus, search panel, shortlist drawer), mobile
 * below (menu sheet). The crafts menu has no regions until DM-10 holds one (request R-0019). The
 * bag is the buyer's own or this browser's (decision 0096); the signed-in buyer is "Account" (0091).
 */
export function SiteHeader({ nav }: { nav: BuyerNav }) {
  const router = useRouter();
  const path = usePathname();
  const active: Active = path.startsWith('/crafts')
    ? 'crafts'
    : path.startsWith('/collections')
      ? 'collections'
      : path.startsWith('/categories')
        ? 'categories'
        : path.startsWith('/gifting')
          ? 'gifting'
          : '';
  const kept = useShortlist();
  const [menu, setMenu] = useState<Menu>(null);
  const [search, setSearch] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [sub, setSub] = useState<'cols' | 'cats' | null>(null);
  const [q, setQ] = useState('');
  const qRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const closeAll = useCallback(() => {
    setMenu(null);
    setSearch(false);
    setDrawer(false);
    setSheet(false);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    const open = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail === 'shortlist') {
        setDrawer(true);
        setSheet(false);
      }
      if (detail === 'search') setSearch(true);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('kalakar:open', open);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('kalakar:open', open);
    };
  }, [closeAll]);

  // The page cannot scroll while a sheet or drawer is open (README §7).
  useEffect(() => {
    document.body.style.overflow = sheet || drawer ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [sheet, drawer]);
  useEffect(() => {
    if (drawer && !still()) {
      drawerRef.current?.animate(
        [
          { transform: 'translateX(40px)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 480, easing: EASE },
      );
    }
  }, [drawer]);
  useEffect(() => {
    if (sheet && !still()) {
      sheetRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: EASE });
    }
  }, [sheet]);
  useEffect(() => {
    if (search) qRef.current?.focus();
  }, [search]);

  const tog = (m: Menu) => () => {
    setMenu((x) => (x === m ? null : m));
    setSearch(false);
  };
  const open = (m: Menu) => () => {
    if (!search) setMenu(m);
  };
  const closeMenu = () => {
    if (menu !== null) setMenu(null);
  };
  const line = (m: Menu, on: boolean) => (menu === m || on ? 'var(--brand)' : 'transparent');
  const go = (e: SyntheticEvent) => {
    e.preventDefault();
    const words = q.trim();
    if (words !== '') {
      closeAll();
      router.push(`/search?q=${encodeURIComponent(words)}`);
    }
  };
  const tries = nav.crafts.slice(0, 4).map(({ name }) => name);
  const columns = Array.from({ length: 6 }, (_, i) => nav.crafts.filter((_c, n) => n % 6 === i));
  const openDrawer = () => {
    setDrawer(true);
    setSheet(false);
    setMenu(null);
    setSearch(false);
  };

  return (
    <header
      onMouseLeave={closeMenu}
      style={{
        // The design places it sticky on every page (README §7).
        position: 'sticky',
        top: '0',
        zIndex: 50,
        background: 'var(--bg)',
        borderBottom: '1px solid var(--line)',
        fontFamily: 'var(--font-body)',
        color: 'var(--text)',
      }}
    >
      <div className="hdr-desktop">
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: '0 var(--gutter)',
            height: '76px',
            display: 'flex',
            alignItems: 'center',
            gap: '44px',
          }}
        >
          <Link
            href="/"
            aria-label="Kalakar home"
            style={{ display: 'flex', flex: 'none', color: 'var(--brand)' }}
          >
            <Logo style={{ width: '140px', height: '40px' }} />
          </Link>
          <nav
            aria-label="Main"
            style={{ display: 'flex', alignItems: 'stretch', gap: '30px', height: '100%' }}
          >
            <button
              type="button"
              onClick={tog('crafts')}
              onMouseEnter={open('crafts')}
              aria-expanded={menu === 'crafts'}
              style={{
                ...navButton,
                boxShadow: `inset 0 -1.5px 0 ${line('crafts', active === 'crafts')}`,
              }}
            >
              Crafts
            </button>
            <button
              type="button"
              onClick={tog('cols')}
              onMouseEnter={open('cols')}
              aria-expanded={menu === 'cols'}
              style={{
                ...navButton,
                boxShadow: `inset 0 -1.5px 0 ${line('cols', active === 'collections')}`,
              }}
            >
              Collections
            </button>
            <button
              type="button"
              onClick={tog('cats')}
              onMouseEnter={open('cats')}
              aria-expanded={menu === 'cats'}
              style={{
                ...navButton,
                boxShadow: `inset 0 -1.5px 0 ${line('cats', active === 'categories')}`,
              }}
            >
              Categories
            </button>
            <Link
              href="/gifting"
              onMouseEnter={closeMenu}
              style={{
                display: 'flex',
                alignItems: 'center',
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
                boxShadow: `inset 0 -1.5px 0 ${active === 'gifting' ? 'var(--brand)' : 'transparent'}`,
              }}
            >
              Gifting
            </Link>
          </nav>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '26px' }}>
            <button
              type="button"
              onClick={() => {
                setSearch((x) => !x);
                setMenu(null);
              }}
              onMouseEnter={closeMenu}
              style={{
                padding: '0',
                border: '0',
                background: 'none',
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
              }}
            >
              Search
            </button>
            <Link
              href="/verify"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--trust)',
              }}
            >
              <Seal
                small
                ink="currentColor"
                ground="#F5F0E7"
                style={{ width: '18px', height: '18px' }}
              />
              Verify
            </Link>
            <button
              type="button"
              onClick={openDrawer}
              style={{
                padding: '0',
                border: '0',
                background: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
              }}
            >
              Shortlist
              {kept.length > 0 && (
                <span
                  style={{
                    minWidth: '18px',
                    height: '18px',
                    padding: '0 5px',
                    boxSizing: 'border-box',
                    borderRadius: 'var(--radius-pill)',
                    background: 'var(--text)',
                    color: 'var(--bg)',
                    font: '500 10.5px/18px var(--font-body)',
                    letterSpacing: '0',
                    textAlign: 'center',
                  }}
                >
                  {kept.length}
                </span>
              )}
            </button>
            <BagLink
              badge
              style={{
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
              }}
            />
            <AccountLink
              style={{
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
              }}
            />
          </div>
        </div>
      </div>
      <div className="hdr-mobile">
        <div
          style={{
            padding: '0 var(--gutter)',
            height: '62px',
            display: 'grid',
            gridTemplateColumns: '1fr auto 1fr',
            alignItems: 'center',
          }}
        >
          <button
            type="button"
            onClick={() => {
              setSheet(true);
            }}
            style={{
              justifySelf: 'start',
              minHeight: '44px',
              padding: '0',
              border: '0',
              background: 'none',
              font: '500 11.5px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--text)',
            }}
          >
            Menu
          </button>
          <Link
            href="/"
            aria-label="Kalakar home"
            style={{ display: 'flex', color: 'var(--brand)' }}
          >
            <Logo style={{ width: '112px', height: '32px' }} />
          </Link>
          <span />
        </div>
      </div>
      {menu === 'crafts' && (
        <div style={panel} className="hdr-desktop-only">
          <div
            style={{
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: '36px var(--gutter) 34px',
              display: 'grid',
              gridTemplateColumns: 'repeat(6,minmax(0,1fr))',
              gap: '28px',
            }}
          >
            {columns.map((crafts, i) => (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {crafts.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/crafts/${c.slug}`}
                    onClick={closeAll}
                    style={{
                      font: '500 19px/1.2 var(--font-display)',
                      fontVariationSettings: 'var(--display-axes)',
                      color: 'var(--text)',
                    }}
                    className="hover-brand"
                  >
                    {c.name}
                  </Link>
                ))}
              </div>
            ))}
          </div>
          <div
            style={{
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: '16px var(--gutter) 22px',
              borderTop: '1px solid var(--line)',
              display: 'flex',
              justifyContent: 'space-between',
              gap: '20px',
              font: '400 13px/1.4 var(--font-body)',
              color: 'var(--text-3)',
            }}
          >
            <span>Crafts are never shown by village or address.</span>
            <Link
              href="/crafts"
              onClick={closeAll}
              style={{ font: '500 13px/1.4 var(--font-body)', whiteSpace: 'nowrap' }}
            >
              Open the craft atlas →
            </Link>
          </div>
        </div>
      )}
      {menu === 'cols' && (
        <div style={panel} className="hdr-desktop-only">
          <div
            style={{
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: '36px var(--gutter) 40px',
              display: 'grid',
              gridTemplateColumns: 'repeat(4,minmax(0,1fr))',
              gap: '36px',
            }}
          >
            {nav.collections.slice(0, 4).map((c) => (
              <Link
                key={c.slug}
                href={`/collections/${c.slug}`}
                onClick={closeAll}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  color: 'var(--text)',
                }}
              >
                <span
                  style={{
                    font: '500 23px/1.15 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                  }}
                >
                  {c.title}
                </span>
                <span
                  style={{
                    font: '400 13.5px/1.5 var(--font-body)',
                    color: 'var(--text-3)',
                    textWrap: 'pretty',
                  }}
                >
                  {c.line}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
      {menu === 'cats' && (
        <div style={panel} className="hdr-desktop-only">
          <div
            style={{
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: '30px var(--gutter) 36px',
              display: 'grid',
              gridTemplateColumns: 'repeat(3,minmax(0,1fr))',
              columnGap: '36px',
            }}
          >
            {nav.categories.map((c) => (
              <Link
                key={c.slug}
                href={`/categories/${c.slug}`}
                onClick={closeAll}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: '16px',
                  padding: '16px 0',
                  borderBottom: '1px solid var(--line)',
                  color: 'var(--text)',
                }}
                className="hover-brand"
              >
                <span
                  style={{
                    font: '500 24px/1.1 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                  }}
                >
                  {c.name}
                </span>
                <span style={{ font: '400 13px/1 var(--font-body)', color: 'var(--text-3)' }}>
                  →
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
      {search && (
        <div style={panel} className="hdr-desktop-only">
          <form
            onSubmit={go}
            style={{
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: '30px var(--gutter) 30px',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                borderBottom: '1px solid var(--text)',
              }}
            >
              <input
                ref={qRef}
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
                  padding: '8px 0 14px',
                  font: '400 clamp(24px,3vw,36px)/1.2 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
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
                  font: '500 11.5px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  color: 'var(--text)',
                }}
              >
                Search →
              </button>
            </div>
            {tries.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '8px',
                  font: '400 13px/1 var(--font-body)',
                  color: 'var(--text-3)',
                }}
              >
                <span style={{ marginRight: '6px' }}>Try</span>
                {tries.map((t) => (
                  <Link
                    key={t}
                    href={`/search?q=${encodeURIComponent(t)}`}
                    onClick={closeAll}
                    style={{
                      padding: '8px 12px',
                      border: '1px solid var(--line-strong)',
                      borderRadius: 'var(--radius-pill)',
                      font: '400 13px/1 var(--font-body)',
                      color: 'var(--text)',
                    }}
                  >
                    {t}
                  </Link>
                ))}
              </div>
            )}
          </form>
        </div>
      )}
      {drawer && (
        <div
          style={{
            position: 'fixed',
            inset: '0',
            zIndex: 100,
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <div
            onClick={closeAll}
            style={{ position: 'absolute', inset: '0', background: 'var(--scrim)' }}
          />
          <aside
            ref={drawerRef}
            aria-label="Shortlist"
            role="dialog"
            style={{
              position: 'relative',
              width: 'min(440px,100%)',
              height: '100%',
              background: 'var(--bg)',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: 'var(--shadow-lift)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
                padding: '22px 28px',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span
                style={{
                  font: '500 28px/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Shortlist
              </span>
              <button
                type="button"
                onClick={closeAll}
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
            <div style={{ flex: '1', overflow: 'auto', padding: '8px 28px' }}>
              {kept.length === 0 && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    padding: '40px 0',
                  }}
                >
                  <span
                    style={{
                      font: '500 22px/1.25 var(--font-display)',
                      fontVariationSettings: 'var(--display-axes)',
                    }}
                  >
                    Nothing here yet.
                  </span>
                  <span
                    style={{
                      font: '400 15px/1.6 var(--font-body)',
                      color: 'var(--text-2)',
                      textWrap: 'pretty',
                    }}
                  >
                    Tap ♡ on any piece to keep it here while you decide. Every piece is one of one,
                    so a shortlist is a promise to yourself, not a reservation.
                  </span>
                </div>
              )}
              {kept.map((s) => (
                <div
                  key={s.listing}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '84px minmax(0,1fr)',
                    gap: '16px',
                    padding: '18px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <Link
                    href={`/pieces/${s.slug}`}
                    onClick={closeAll}
                    aria-label={s.title}
                    style={{
                      position: 'relative',
                      display: 'block',
                      aspectRatio: '4/5',
                      overflow: 'hidden',
                      opacity: s.availability === 'sold' ? 0.62 : 1,
                    }}
                  >
                    <Photo picture={s.picture} wanted={200} alt="" />
                  </Link>
                  <div
                    style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '0' }}
                  >
                    <Link
                      href={`/pieces/${s.slug}`}
                      onClick={closeAll}
                      style={{
                        font: '500 18px/1.2 var(--font-display)',
                        fontVariationSettings: 'var(--display-axes)',
                        color: 'var(--text)',
                      }}
                    >
                      {s.title}
                    </Link>
                    <span style={{ font: '400 13px/1.3 var(--font-body)', color: 'var(--text-3)' }}>
                      {makerLine(s)}
                    </span>
                    <span style={{ font: '500 14px/1.3 var(--font-body)' }}>{priceLine(s)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        toggleKept(s);
                      }}
                      style={{
                        alignSelf: 'flex-start',
                        marginTop: '4px',
                        padding: '0',
                        border: '0',
                        background: 'none',
                        font: '400 12.5px/1 var(--font-body)',
                        color: 'var(--text-3)',
                        textDecoration: 'underline',
                        textUnderlineOffset: '3px',
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div
              style={{
                padding: '18px 28px',
                borderTop: '1px solid var(--line)',
                font: '400 12.5px/1.5 var(--font-body)',
                color: 'var(--text-3)',
              }}
            >
              Saved on this device.
            </div>
          </aside>
        </div>
      )}
      {sheet && (
        <div
          ref={sheetRef}
          role="dialog"
          aria-label="Menu"
          className="hdr-mobile-only"
          style={{
            position: 'fixed',
            inset: '0',
            zIndex: 100,
            background: 'var(--bg)',
            flexDirection: 'column',
            overflow: 'auto',
          }}
        >
          <div
            style={{
              flex: 'none',
              height: '62px',
              padding: '0 var(--gutter)',
              display: 'grid',
              gridTemplateColumns: '1fr auto 1fr',
              alignItems: 'center',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <button
              type="button"
              onClick={closeAll}
              style={{
                justifySelf: 'start',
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
            <span style={{ display: 'flex', color: 'var(--brand)' }}>
              <Logo style={{ width: '112px', height: '32px' }} />
            </span>
          </div>
          <form onSubmit={go} style={{ padding: '18px var(--gutter) 6px' }}>
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
              }}
              placeholder="Search pieces, crafts, makers"
              aria-label="Search"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                border: '0',
                borderBottom: '1px solid var(--text)',
                background: 'none',
                outline: 'none',
                padding: '10px 0',
                font: '400 22px/1.2 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            />
          </form>
          <nav
            aria-label="Main"
            style={{ display: 'flex', flexDirection: 'column', padding: '8px var(--gutter)' }}
          >
            <Link href="/crafts" onClick={closeAll} style={sheetLink}>
              Crafts
            </Link>
            <button
              type="button"
              onClick={() => {
                setSub((x) => (x === 'cols' ? null : 'cols'));
              }}
              style={sheetToggle}
            >
              Collections
              <span style={{ font: '400 18px/1 var(--font-body)', color: 'var(--text-3)' }}>
                {sub === 'cols' ? '−' : '+'}
              </span>
            </button>
            {sub === 'cols' && (
              <div style={{ display: 'flex', flexDirection: 'column', padding: '8px 0 12px' }}>
                {nav.collections.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/collections/${c.slug}`}
                    onClick={closeAll}
                    style={{
                      padding: '10px 0',
                      font: '400 17px/1.3 var(--font-body)',
                      color: 'var(--text)',
                    }}
                  >
                    {c.title}
                  </Link>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setSub((x) => (x === 'cats' ? null : 'cats'));
              }}
              style={sheetToggle}
            >
              Categories
              <span style={{ font: '400 18px/1 var(--font-body)', color: 'var(--text-3)' }}>
                {sub === 'cats' ? '−' : '+'}
              </span>
            </button>
            {sub === 'cats' && (
              <div style={{ display: 'flex', flexDirection: 'column', padding: '8px 0 12px' }}>
                {nav.categories.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/categories/${c.slug}`}
                    onClick={closeAll}
                    style={{
                      padding: '10px 0',
                      font: '400 17px/1.3 var(--font-body)',
                      color: 'var(--text)',
                    }}
                  >
                    {c.name}
                  </Link>
                ))}
              </div>
            )}
            <Link href="/gifting" onClick={closeAll} style={sheetLink}>
              Corporate gifting
            </Link>
          </nav>
          <div
            style={{
              marginTop: 'auto',
              padding: '24px var(--gutter) 32px',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <Link
              href="/verify"
              onClick={closeAll}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                minHeight: '44px',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--trust)',
              }}
            >
              <Seal
                small
                ink="currentColor"
                ground="#F5F0E7"
                style={{ width: '20px', height: '20px' }}
              />
              Verify a tag
            </Link>
            <button
              type="button"
              onClick={openDrawer}
              style={{
                display: 'flex',
                alignItems: 'center',
                minHeight: '44px',
                padding: '0',
                border: '0',
                background: 'none',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
              }}
            >
              Shortlist · {kept.length}
            </button>
            <BagLink
              badge={false}
              onClick={closeAll}
              style={{
                minHeight: '44px',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
              }}
            />
            <AccountLink
              onClick={closeAll}
              style={{
                display: 'flex',
                alignItems: 'center',
                minHeight: '44px',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text)',
              }}
            />
          </div>
        </div>
      )}
    </header>
  );
}
