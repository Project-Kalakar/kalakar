import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';

// Addresses without a library: the console's pages are few, and each is one path.
const CHANGED = 'khub:navigate';

export function go(href: string, replace = false): void {
  if (replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
  window.scrollTo(0, 0);
  dispatchEvent(new Event(CHANGED));
}

/** Where the console is: its path and its query. */
export function useLocation(): URL {
  const [at, setAt] = useState(() => new URL(window.location.href));
  useEffect(() => {
    const moved = () => {
      setAt(new URL(window.location.href));
    };
    addEventListener('popstate', moved);
    addEventListener(CHANGED, moved);
    return () => {
      removeEventListener('popstate', moved);
      removeEventListener(CHANGED, moved);
    };
  }, []);
  return at;
}

/** A link within the console: opened in place, or in a new tab when asked for. */
export function A({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || href === undefined || href.startsWith('http')) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    go(href);
  };
  return <a href={href} onClick={open} {...props} />;
}
