// Serves the console's built files (checklist 1.73): what is in dist/, and index.html for any other
// address the console's own screens use. /api/admin belongs to the reverse proxy in front (1.65);
// until there is one, KALAKAR_ADMIN_API_TARGET names the seed host to pass it to, on the same origin
// as the console's cookies require (decision 0025), as Vite's preview does.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request as forward } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./dist/', import.meta.url));
const port = Number(process.env['PORT'] ?? 3200);
const api = process.env['KALAKAR_ADMIN_API_TARGET'];
const target = api === undefined || api === '' ? null : new URL(api);
/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};
const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
  'content-security-policy':
    "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; form-action 'self'",
};

/**
 * Passes one request to the seed host as it came, the Host header included: the admin BFF compares it
 * with the Origin (decision 0025). A host that cannot be reached is a 502, never an error page.
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {URL} to
 */
function pass(request, response, to) {
  const upstream = forward(
    {
      hostname: to.hostname,
      port: to.port,
      method: request.method,
      path: request.url,
      headers: request.headers,
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502, HEADERS);
    response.end();
  });
  request.pipe(upstream);
}

/** The file an address names inside dist/, or null for one outside it. */
function fileOf(/** @type {string} */ address) {
  const path = decodeURIComponent(address.split('?')[0] ?? '/');
  const full = normalize(join(root, path));
  return full.startsWith(root) || full + sep === root ? full : null;
}

createServer((request, response) => {
  for (const [name, value] of Object.entries(HEADERS)) response.setHeader(name, value);
  if (target !== null && /^\/api\/admin(?:[/?]|$)/.test(request.url ?? '')) {
    pass(request, response, target);
    return;
  }
  void (async () => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, HEADERS).end();
      return;
    }
    let file = fileOf(request.url ?? '/');
    if (file === null) {
      response.writeHead(404, HEADERS).end();
      return;
    }
    const found = await stat(file).catch(() => null);
    if (!found?.isFile()) file = join(root, 'index.html');
    // Hashed assets never change; the page and the service worker are always asked for again.
    const cache = file.includes(`${sep}assets${sep}`)
      ? 'public, max-age=31536000, immutable'
      : 'no-cache';
    response.writeHead(200, {
      ...HEADERS,
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': cache,
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).pipe(response);
  })().catch(() => {
    if (!response.headersSent) response.writeHead(500, HEADERS);
    response.end();
  });
}).listen(port, '0.0.0.0');
