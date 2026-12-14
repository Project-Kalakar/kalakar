// Runs ESLint over the repository in parts, each in its own process with its own heap. Run whole,
// the typed rules of every service at once outgrew a 6 GB heap in session 17. Together the parts
// cover exactly what `eslint .` covers: the apps, the services in two halves, and everything else.
//
//   node infra/tools/lint-in-parts.mjs
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

// A folder that holds only ignored files (a service with nothing but its schema yet) is not an error.
const eslint = [
  '--max-old-space-size=6144',
  'node_modules/eslint/bin/eslint.js',
  '--no-error-on-unmatched-pattern',
];
const services = readdirSync('services', { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `services/${entry.name}`)
  .toSorted();
const half = Math.ceil(services.length / 2);
const parts = [
  ['apps'],
  services.slice(0, half),
  services.slice(half),
  ['.', '--ignore-pattern', 'apps/**', '--ignore-pattern', 'services/**'],
];

let failed = false;
for (const part of parts) {
  process.stdout.write(`eslint ${part.join(' ')}\n`);
  const run = spawnSync(process.execPath, [...eslint, ...part], { stdio: 'inherit' });
  if (run.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
