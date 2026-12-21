import { expect, test } from '@playwright/test';

for (const [name, url] of [
  ['admin', 'http://localhost:4318/'],
  ['ops', 'http://localhost:4319/'],
  ['buyer', 'http://127.0.0.1:4320/favicon.svg'],
] as const) {
  test(name + ' built HTTP server protects its responses', async ({ request }) => {
    const response = await request.get(url);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toBe(
      name === 'buyer'
        ? 'camera=(), microphone=(), geolocation=()'
        : 'camera=(self), microphone=(), geolocation=()',
    );
    for (const rule of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'"]) {
      expect(headers['content-security-policy']).toContain(rule);
    }
    if (name !== 'buyer') expect(headers['content-security-policy']).toContain("script-src 'self'");
  });
}
