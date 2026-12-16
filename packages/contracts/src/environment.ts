/**
 * Where the program runs. Anything but an exact `development` or `test` is production, a missing
 * setting included: what may only run in development must be asked for by name (decision 0019).
 *
 * It is `KALAKAR_ENV` and not `NODE_ENV`, which the host's image sets to `production` everywhere.
 */
export type Environment = 'production' | 'development' | 'test';

export function environment(env: Readonly<Record<string, string | undefined>>): Environment {
  const value = env['KALAKAR_ENV'];
  return value === 'development' || value === 'test' ? value : 'production';
}

/**
 * The buyer site's own origin (`BUYER_SITE_ORIGIN`): where Google returns a buyer, and the only
 * origin a buyer's change may come from. Required in production; elsewhere compose's buyer site.
 */
export function buyerSiteOrigin(env: Readonly<Record<string, string | undefined>>): string {
  const given = env['BUYER_SITE_ORIGIN']?.trim();
  if (!given) {
    if (environment(env) === 'production') throw new Error('BUYER_SITE_ORIGIN is not set');
    return 'http://localhost:3100';
  }
  const url = new URL(given);
  if (url.origin !== given.replace(/\/$/, '')) {
    throw new Error('BUYER_SITE_ORIGIN is not an origin');
  }
  return url.origin;
}
