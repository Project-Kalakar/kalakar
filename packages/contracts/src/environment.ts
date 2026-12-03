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
