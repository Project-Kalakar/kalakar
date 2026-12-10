// The console's service worker (task 1.76): keeps the console's own pages so that a visitor's phone
// opens it with no signal, to capture applicants into the sealed queue. Nothing from the API is ever
// kept here: every /api request goes to the network or fails.

interface ExtendableEventLike extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface WorkerScope {
  readonly location: Location;
  addEventListener(
    type: 'install' | 'activate',
    listener: (event: ExtendableEventLike) => void,
  ): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  skipWaiting(): Promise<void>;
  readonly clients: { claim(): Promise<void> };
}

const worker = self as unknown as WorkerScope;
const SHELL = 'kalakar-admin-shell-v1';

/**
 * The page and every script and style it names: the page that installed this worker loaded them
 * before the worker could see it, so they are fetched again here.
 */
async function keepShell(): Promise<void> {
  const cache = await caches.open(SHELL);
  const page = await fetch('/', { cache: 'no-store' });
  if (!page.ok) throw new Error('The console page could not be kept');
  const html = await page.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].flatMap(([, path]) =>
    path === undefined ? [] : [path],
  );
  await cache.put('/', page);
  await cache.addAll(assets);
}

worker.addEventListener('install', (event) => {
  event.waitUntil(keepShell().then(() => worker.skipWaiting()));
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== SHELL).map((name) => caches.delete(name))),
      )
      .then(() => worker.clients.claim()),
  );
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== worker.location.origin ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }
  // Every page is the one console page; its scripts and styles are kept by their own address.
  const key = request.mode === 'navigate' ? '/' : request;
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(key, response.clone());
        return response;
      } catch (error) {
        // A kept response may say it varies by Origin; the console's own page and scripts do not.
        const kept = await cache.match(key, { ignoreVary: true });
        if (kept !== undefined) return kept;
        throw error;
      }
    })(),
  );
});
