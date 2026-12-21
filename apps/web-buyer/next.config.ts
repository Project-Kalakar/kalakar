import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/**
 * The buyer site (task 1.52, decision 0046). It talks only to its own BFF (apps/README): pages read
 * it on the server (`BUYER_API_ORIGIN`, read at request time), and a picture is passed on by a route
 * handler until there is a CDN (decision 0040).
 */

const config: NextConfig = {
  // The container's build (apps/web-buyer/Dockerfile) asks for Next.js's own server and its traced
  // files only; a local build serves with `next start`.
  ...(process.env['NEXT_OUTPUT'] === 'standalone'
    ? {
        output: 'standalone' as const,
        outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
      }
    : {}),
  poweredByHeader: false,
  reactStrictMode: true,
  // Workspace packages resolve to their built output; nothing else is transpiled.
  transpilePackages: [],
  headers() {
    return Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: "base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
          },
        ],
      },
    ]);
  },
};

export default config;
