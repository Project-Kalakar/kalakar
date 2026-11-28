// Self-test for the folder-boundary rules (checklist 0.06; run in CI with 0.24).
//
// Copies boundaries-fixture/ to a temporary folder, links one fixture service into
// node_modules under a workspace-style name, runs the real dependency-cruiser CLI with the
// real configuration, and passes only if it reports exactly the planted violations:
// none missing (a rule that cannot fire is decorative) and none extra (an allowed import
// must stay allowed).
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const configPath = path.join(repoRoot, '.dependency-cruiser.mjs');

/** Planted violations as `rule | from -> to`, paths relative to the fixture root. */
const EXPECTED = [
  'app-to-backend | apps/web/src/main.ts -> services/beta/src/index.ts',
  'app-to-other-app | apps/web/src/main.ts -> apps/admin/src/main.ts',
  'engine-to-other-engine | engines/pricing/src/index.ts -> engines/payout/src/index.ts',
  'engine-to-service | engines/pricing/src/index.ts -> services/beta/src/index.ts',
  'host-into-module-internals | hosts/seed/src/main.ts -> services/beta/src/domain/secret.ts',
  'into-app | services/gamma/src/index.ts -> apps/web/src/main.ts',
  'into-host | services/gamma/src/index.ts -> hosts/seed/src/main.ts',
  'into-reference | services/gamma/src/ref.ts -> kalakar-reference/x.ts',
  'package-to-non-package | packages/ids/src/index.ts -> services/beta/src/index.ts',
  'service-to-engine | services/alpha/src/index.ts -> engines/pricing/src/index.ts',
  'service-to-other-service | services/alpha/src/index.ts -> services/beta/src/index.ts',
  'service-to-other-service | services/delta/src/index.ts -> services/beta/src/index.ts',
  'unresolvable-import | services/gamma/src/index.ts -> ./missing.js',
].sort();

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null;
}

/**
 * @param {string} text
 * @returns {unknown}
 */
function parseJson(text) {
  return JSON.parse(text);
}

/** @returns {Promise<string>} absolute path of the dependency-cruiser CLI */
async function depcruiseBin() {
  // The package does not export its package.json, so read it from the root node_modules,
  // where pnpm links every root devDependency.
  const pkgPath = path.join(repoRoot, 'node_modules', 'dependency-cruiser', 'package.json');
  const pkg = parseJson(await readFile(pkgPath, 'utf8'));
  const bin = isRecord(pkg) && isRecord(pkg['bin']) ? pkg['bin']['depcruise'] : undefined;
  if (typeof bin !== 'string') throw new Error('dependency-cruiser has no depcruise binary');
  return path.join(path.dirname(pkgPath), bin);
}

/**
 * Reads the violations from dependency-cruiser's JSON output, checking its shape.
 * @param {unknown} result
 * @returns {string[]} each as `rule | from -> to`
 */
function violationsOf(result) {
  const summary = isRecord(result) ? result['summary'] : undefined;
  const violations = isRecord(summary) ? summary['violations'] : undefined;
  if (!Array.isArray(violations)) throw new Error('unexpected dependency-cruiser output');
  return violations.map((/** @type {unknown} */ v) => {
    const rule = isRecord(v) ? v['rule'] : undefined;
    const name = isRecord(rule) ? rule['name'] : undefined;
    const from = isRecord(v) ? v['from'] : undefined;
    const to = isRecord(v) ? v['to'] : undefined;
    if (typeof name !== 'string' || typeof from !== 'string' || typeof to !== 'string') {
      throw new Error('unexpected violation shape in dependency-cruiser output');
    }
    return `${name} | ${from} -> ${to}`;
  });
}

const work = await mkdtemp(path.join(tmpdir(), 'klk-boundaries-'));
try {
  await cp(path.join(here, 'boundaries-fixture'), work, { recursive: true });
  await mkdir(path.join(work, 'node_modules', '@kalakar'), { recursive: true });
  await symlink(
    path.join(work, 'services', 'beta'),
    path.join(work, 'node_modules', '@kalakar', 'svc-beta'),
    'junction',
  );

  const run = spawnSync(
    process.execPath,
    [
      await depcruiseBin(),
      'apps',
      'services',
      'engines',
      'packages',
      'hosts',
      '--config',
      configPath,
      '--output-type',
      'json',
    ],
    { cwd: work, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.error) throw run.error;
  if (run.stdout.trim() === '') {
    throw new Error(`dependency-cruiser printed nothing:\n${run.stderr}`);
  }

  const actual = violationsOf(parseJson(run.stdout)).sort();
  const missing = EXPECTED.filter((e) => !actual.includes(e));
  const extra = actual.filter((a) => !EXPECTED.includes(a));
  const report = [
    `boundary self-test: ${String(actual.length)} reported, ${String(EXPECTED.length)} planted`,
  ];
  for (const m of missing) report.push(`  MISSING ${m}`);
  for (const x of extra) report.push(`  EXTRA   ${x}`);
  const failed = missing.length > 0 || extra.length > 0;
  report.push(failed ? 'FAIL' : 'PASS: every planted violation reported, nothing else');
  process.stdout.write(`${report.join('\n')}\n`);
  process.exitCode = failed ? 1 : 0;
} finally {
  await rm(work, { recursive: true, force: true });
}
