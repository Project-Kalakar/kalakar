// Data-model manifest check (checklist 0.17; run in CI by 0.23).
//
// Reads docs/data-model/MANIFEST.md and fails unless:
//   1. every listed copy exists and has the listed md5;
//   2. every listed source in kalakar-reference/ exists and has the same md5;
//   3. git stores every copy without line-ending conversion (attribute `text` unset);
//   4. every data-model-named file in the code (DM-nn_* or 0001_dm-nn_*) is listed;
//   5. every data-model file in kalakar-reference/02_data-models/ (PDFs and HTML aside) is
//      either copied or listed as deliberately not copied, and no "not copied" file has a copy.
//
// Run after a fresh clone: `pnpm manifest:check`. Never edits anything.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const manifestPath = 'docs/data-model/MANIFEST.md';
const referenceModels = 'kalakar-reference/02_data-models';

/** Folders never searched for stray copies. */
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'kalakar-reference',
  'dist',
  'build',
  'coverage',
  '.next',
]);
/** A file name that marks a data-model file. */
const DM_NAME = /^(DM-\d\d_|0\d{3}_dm-\d\d_)/;

const COPY_ROW = /^\| `([^`]+)` \| `([^`]+)` \| (DM-\d\d) \| (\d+\.\d+) \| `([0-9a-f]{32})` \|$/;
const NOT_COPIED_ROW = /^\| `([^`]+)` \| (DM-\d\d) \| `([0-9a-f]{32})` \| .+ \|$/;

/** @typedef {{ copy: string, source: string, dm: string, version: string, md5: string }} CopyRow */
/** @typedef {{ source: string, dm: string, md5: string }} NotCopiedRow */

/**
 * @param {string} rel path relative to the repository root, with forward slashes
 * @returns {Promise<string | undefined>} md5 in hex, or undefined if the file is missing
 */
async function md5Of(rel) {
  try {
    const bytes = await readFile(path.join(repoRoot, rel));
    return createHash('md5').update(bytes).digest('hex');
  } catch {
    return undefined;
  }
}

/**
 * @param {string} dirRel
 * @returns {Promise<string[]>} every file under dirRel, relative to the root, forward slashes
 */
async function walk(dirRel) {
  /** @type {string[]} */
  const found = [];
  const entries = await readdir(path.join(repoRoot, dirRel), { withFileTypes: true });
  for (const entry of entries) {
    const rel = dirRel === '' ? entry.name : `${dirRel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) found.push(...(await walk(rel)));
    } else if (entry.isFile()) {
      found.push(rel);
    }
  }
  return found;
}

/**
 * @param {string} text
 * @returns {{ copies: CopyRow[], notCopied: NotCopiedRow[], unparsed: string[] }}
 */
function parseManifest(text) {
  /** @type {CopyRow[]} */
  const copies = [];
  /** @type {NotCopiedRow[]} */
  const notCopied = [];
  /** @type {string[]} */
  const unparsed = [];
  let section = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      section = line.slice(3).trim();
      continue;
    }
    if (!line.startsWith('| `')) continue;
    const copy = section === 'Copies' ? COPY_ROW.exec(line) : null;
    const skipped = section === 'Deliberately not copied' ? NOT_COPIED_ROW.exec(line) : null;
    if (copy) {
      const [, c = '', s = '', dm = '', version = '', md5 = ''] = copy;
      copies.push({ copy: c, source: s, dm, version, md5 });
    } else if (skipped) {
      const [, s = '', dm = '', md5 = ''] = skipped;
      notCopied.push({ source: s, dm, md5 });
    } else {
      unparsed.push(line);
    }
  }
  return { copies, notCopied, unparsed };
}

/**
 * @param {string[]} paths
 * @returns {Map<string, string>} path -> value of git's `text` attribute
 */
function textAttributes(paths) {
  const out = execFileSync('git', ['check-attr', 'text', '--', ...paths], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  /** @type {Map<string, string>} */
  const attrs = new Map();
  for (const line of out.split('\n')) {
    const match = /^(.*): text: (\S+)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) attrs.set(match[1], match[2]);
  }
  return attrs;
}

async function main() {
  /** @type {string[]} */
  const problems = [];
  const text = await readFile(path.join(repoRoot, manifestPath), 'utf8');
  const { copies, notCopied, unparsed } = parseManifest(text);

  for (const line of unparsed) problems.push(`unreadable manifest row: ${line}`);
  if (copies.length === 0) problems.push('the manifest lists no copies');

  // 0109, 0113, 0144, 0159: explicitly pair the local revision files. Delivered sources stay in the reference.
  const revision = new Map([
    [
      'services/notification/src/infrastructure/migrations/0002_dm-16_migration_v1_3.js',
      'docs/data-model/versions/DM-16/DM-16_migration_v1_3.js',
    ],
    [
      'services/notification/tests/integration/DM-16_v1_3_behavioural_tests.js',
      'docs/data-model/versions/DM-16/DM-16_v1_3_behavioural_tests.js',
    ],
    [
      'services/media/src/infrastructure/migrations/0002_dm-15_migration_v1_2.js',
      'docs/data-model/versions/DM-15/DM-15_migration_v1_2.js',
    ],
    [
      'services/media/tests/integration/DM-15_v1_2_behavioural_tests.js',
      'docs/data-model/versions/DM-15/DM-15_v1_2_behavioural_tests.js',
    ],
    [
      'services/corporate/src/infrastructure/migrations/0002_dm-13_migration_v1_2.sql',
      'docs/data-model/versions/DM-13/DM-13_migration_v1_2.sql',
    ],
    [
      'services/corporate/tests/integration/DM-13_v1_2_behavioural_tests.sql',
      'docs/data-model/versions/DM-13/DM-13_v1_2_behavioural_tests.sql',
    ],
    [
      'services/order/src/infrastructure/migrations/0002_dm-12_migration_v1_3.sql',
      'docs/data-model/versions/DM-12/DM-12_migration_v1_3.sql',
    ],
    [
      'services/order/tests/integration/DM-12_v1_3_behavioural_tests.sql',
      'docs/data-model/versions/DM-12/DM-12_v1_3_behavioural_tests.sql',
    ],
  ]);
  const localSources = new Set(revision.values());
  for (const [copy, source] of revision) {
    const dm = path.posix.basename(path.posix.dirname(source));
    const version = dm === 'DM-12' || dm === 'DM-16' ? '1.3' : '1.2';
    if (
      !copies.some(
        (row) =>
          row.source === source && row.copy === copy && row.dm === dm && row.version === version,
      )
    )
      problems.push('Missing ' + dm + ' revision pair ' + copy);
  }
  // 1 and 2: md5 of every copy and every source.
  for (const row of copies) {
    if (revision.get(row.copy) !== row.source && !row.source.startsWith(`${referenceModels}/`)) {
      problems.push(`${row.copy}: source is not in ${referenceModels}/`);
    }
    const copyMd5 = await md5Of(row.copy);
    const sourceMd5 = await md5Of(row.source);
    if (copyMd5 === undefined) problems.push(`${row.copy}: missing`);
    else if (copyMd5 !== row.md5)
      problems.push(`${row.copy}: md5 ${copyMd5}, manifest says ${row.md5}`);
    if (sourceMd5 === undefined) problems.push(`${row.source}: missing`);
    else if (sourceMd5 !== row.md5)
      problems.push(`${row.source}: md5 ${sourceMd5}, manifest says ${row.md5}`);
  }
  for (const row of notCopied) {
    const sourceMd5 = await md5Of(row.source);
    if (sourceMd5 === undefined) problems.push(`${row.source}: missing`);
    else if (sourceMd5 !== row.md5)
      problems.push(`${row.source}: md5 ${sourceMd5}, manifest says ${row.md5}`);
  }

  // 3: git must keep every copy byte for byte.
  if (copies.length > 0) {
    const attrs = textAttributes(copies.map((row) => row.copy));
    for (const row of copies) {
      const value = attrs.get(row.copy);
      if (value !== 'unset')
        problems.push(`${row.copy}: git attribute text is ${value ?? 'unknown'}, needs -text`);
    }
  }

  // 4: no unlisted data-model file in the code.
  const listedCopies = new Set(copies.map((row) => row.copy));
  const notCopiedNames = new Set(notCopied.map((row) => path.posix.basename(row.source)));
  for (const file of await walk('')) {
    const name = path.posix.basename(file);
    if (notCopiedNames.has(name))
      problems.push(`${file}: copy of a file the manifest says is not copied`);
    else if (DM_NAME.test(name) && !listedCopies.has(file) && !localSources.has(file))
      problems.push(`${file}: data-model file not in the manifest`);
  }

  // 5: every reference data-model file is accounted for.
  const accounted = new Set([
    ...copies.map((row) => row.source),
    ...notCopied.map((row) => row.source),
  ]);
  for (const file of await walk(referenceModels)) {
    if (/\.(pdf|html)$/i.test(file)) continue;
    if (!accounted.has(file)) problems.push(`${file}: neither copied nor listed as not copied`);
  }

  if (problems.length > 0) {
    const lines = problems.map((problem) => `FAIL  ${problem}`);
    lines.push(`manifest check: ${String(problems.length)} problem(s)`);
    process.stderr.write(`${lines.join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `manifest check: ${String(copies.length)} copies and ${String(notCopied.length)} not-copied files, every md5 matches\n`,
  );
}

await main();
