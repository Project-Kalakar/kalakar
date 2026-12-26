// Result reader for the data-model behavioural suites (checklist 0.27; used by CI, 0.29–0.47).
//
//   node infra/tools/read-suite-results.mjs <output-folder> <suite>...
//   node infra/tools/read-suite-results.mjs <output-folder> --pg | --mongo | --all
//
// Each suite's raw output is <output-folder>/<suite>.txt, as infra/scripts/run-suites.sh writes
// it. Every suite prints its result its own way; this reads each in its own format and passes
// only if the suite reports no failure AND its total is exactly the stated one (plan §B8 stage 0
// step 6; CLAUDE.md rule 4). A count that differs is reported, never adjusted. A summary that is
// missing, or printed more than once, is a failure: a suite that stopped early prints none.
//
// Writes a table to standard output and, under GitHub Actions, to the job summary.
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Stated totals. Plan §B8 stage 0 step 6, except where noted. DM-17's stated 307 is 202 (its
 * PostgreSQL suite) + 28 (DM-17_merkle_verify.py) + 77 (ClickHouse, run once analytics is
 * built), from DM-17's own cover and §16. DM-00's switch primitive: 14 (checklist 0.47).
 * @type {Record<string, number>}
 */
const EXPECTED = {
  'DM-00': 14,
  // 92 in revision 1.2; revision 1.3's ten more run after them (decision 0101).
  'DM-01': 102,
  'DM-02': 88,
  'DM-03': 64,
  // 64 in revision 1.2; revision 1.3's nine more run after them (decision 0098).
  'DM-04': 73,
  'DM-05': 84,
  'DM-06': 214,
  'DM-07': 212,
  'DM-08': 176,
  'DM-09': 175,
  'DM-10': 179,
  'DM-11': 202,
  'DM-12': 254,
  'DM-13': 412, // 385 delivered + 27 enquiry probes (0113)
  'DM-14': 361,
  'DM-15': 304 + 222, // 1.1, then 1.2 after a populated upgrade (0144)
  'DM-16': 575 + 67, // 1.2 plus 1.3 draft, review and payment-topic checks (0159)
  'DM-17': 202,
  'DM-17-merkle': 28,
  'DM-18': 488,
};
const PG_SUITES = Object.keys(EXPECTED).filter((s) => !['DM-10', 'DM-15', 'DM-16'].includes(s));
const MONGO_SUITES = ['DM-10', 'DM-15', 'DM-16'];

/** @typedef {{ passed: number, failed: number, total: number }} Result */

class ReadError extends Error {}

/**
 * @param {string} text
 * @param {RegExp} pattern a global pattern
 * @returns {RegExpExecArray} the only match
 */
function only(text, pattern) {
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new ReadError(
      `expected one summary matching ${String(pattern)}, found ${String(matches.length)}`,
    );
  }
  const [match] = matches;
  if (match === undefined) throw new ReadError('no match');
  return match;
}

/** @param {string | undefined} s */
function num(s) {
  if (s === undefined || !/^\d+$/.test(s.trim())) throw new ReadError(`not a number: ${String(s)}`);
  return Number(s.trim());
}

/**
 * A psql result table: the header naming the columns, a rule line, then one row of numbers.
 * @param {string} text
 * @param {string[]} columns header names, in order
 * @returns {number[]} the row's values for those columns
 */
function psqlRow(text, columns) {
  const lines = text.split('\n');
  const want = columns.join('|');
  const at = lines.flatMap((line, i) => (line.replace(/\s+/g, '') === want ? [i] : []));
  if (at.length !== 1) {
    throw new ReadError(`expected one "${columns.join(' | ')}" table, found ${String(at.length)}`);
  }
  const [i = 0] = at;
  const row = lines[i + 2];
  if (row === undefined) throw new ReadError('table has no row');
  return row.split('|').map(num);
}

/**
 * Per-format readers.
 * @type {Record<string, (text: string) => Result>}
 */
const READERS = {
  // DM-01..05: one line per check, a NOTICE or a result row, "pass  …" or "FAIL  …".
  notice: (text) => {
    const lines = text.split('\n');
    const passed = lines.filter((l) => /^\s*pass {2}\S|NOTICE: {2}pass {2}\S/.test(l)).length;
    const failed = lines.filter((l) =>
      /^\s*FAIL {2}\S|(WARNING|NOTICE): {2}FAIL {2}\S/.test(l),
    ).length;
    return { passed, failed, total: passed + failed };
  },
  // DM-06, DM-07: assertions | passed | failed
  assertionsPassedFailed: (text) => {
    const [total = 0, passed = 0, failed = 0] = psqlRow(text, ['assertions', 'passed', 'failed']);
    return { passed, failed, total };
  },
  // DM-08, 09, 11, 12: passed | failed | total
  passedFailedTotal: (text) => {
    const [passed = 0, failed = 0, total = 0] = psqlRow(text, ['passed', 'failed', 'total']);
    return { passed, failed, total };
  },
  // DM-12 1.3 has its own summary. Require both suites and their individual counts.
  dm12: (text) => {
    const [p = 0, f = 0, t = 0] = psqlRow(text, ['passed', 'failed', 'total']);
    const [rp = 0, rf = 0, rt = 0] = psqlRow(text, [
      'revision_passed',
      'revision_failed',
      'revision_total',
    ]);
    if (t !== 239 || rt !== 15 || p + f !== t || rp + rf !== rt)
      throw new ReadError('DM-12 suite sizes differ from 239 + 15');
    return { passed: p + rp, failed: f + rf, total: t + rt };
  },
  // DM-13: assertions | passing | refusals | distinct_refusers | acceptances
  dm13: (text) => {
    const [total = 0, passed = 0] = psqlRow(text, [
      'assertions',
      'passing',
      'refusals',
      'distinct_refusers',
      'acceptances',
    ]);
    const [rp = 0, rf = 0, rt = 0] = psqlRow(text, [
      'revision_passed',
      'revision_failed',
      'revision_total',
    ]);
    if (total !== 385 || passed > total || rt !== 27 || rp + rf !== rt)
      throw new ReadError('DM-13 suite sizes differ from 385 + 27');
    return { passed: passed + rp, failed: total - passed + rf, total: total + rt };
  },
  // DM-14: assertions | passing | failing
  dm14: (text) => {
    const [total = 0, passed = 0, failed = 0] = psqlRow(text, ['assertions', 'passing', 'failing']);
    return { passed, failed, total };
  },
  // DM-17: "DM-17 audit suite: 202 assertions, 202 passing; …"
  dm17: (text) => {
    const m = only(text, /DM-17 audit suite: (\d+) assertions, (\d+) passing/g);
    const total = num(m[1]);
    const passed = num(m[2]);
    return { passed, failed: total - passed, total };
  },
  // DM-17_merkle_verify.py: "merkle_verify: 28 passed, 0 failed, 28 total"
  merkle: (text) => {
    const m = only(text, /merkle_verify: (\d+) passed, (\d+) failed, (\d+) total/g);
    return { passed: num(m[1]), failed: num(m[2]), total: num(m[3]) };
  },
  // DM-18: six "RESULT kalakar_eng_<x> pass=N fail=M" lines, one per engine database.
  dm18: (text) => {
    const lines = [...text.matchAll(/^RESULT (kalakar_eng_[a-z]+) pass=(\d+) fail=(\d+)$/gm)];
    const databases = new Set(lines.map((m) => m[1]));
    if (lines.length !== 6 || databases.size !== 6) {
      throw new ReadError(
        `expected six RESULT lines for six databases, found ${String(lines.length)}`,
      );
    }
    const passed = lines.reduce((sum, m) => sum + num(m[2]), 0);
    const failed = lines.reduce((sum, m) => sum + num(m[3]), 0);
    return { passed, failed, total: passed + failed };
  },
  // DM-00 switch primitive: "RESULT switch primitive pass=14 fail=0"
  dm00: (text) => {
    const m = only(text, /RESULT switch primitive pass=(\d+) fail=(\d+)/g);
    const passed = num(m[1]);
    const failed = num(m[2]);
    return { passed, failed, total: passed + failed };
  },
  // DM-10: "KLK DM-10 behavioural tests: 179 of 179 passed"
  dm10: (text) => {
    const m = only(text, /KLK DM-10 behavioural tests: (\d+) of (\d+) passed/g);
    const passed = num(m[1]);
    const total = num(m[2]);
    return { passed, failed: total - passed, total };
  },
  // Neither a duplicate summary nor an offsetting change of totals can hide a missing check.
  dm15: (text) => {
    const base = only(text, /^DM-15: (\d+) passed, (\d+) failed, (\d+) assertions$/gm);
    const video = only(text, /^DM-15 1\.2: (\d+) passed, (\d+) failed, (\d+) assertions$/gm);
    for (const [line, count] of /** @type {const} */ ([
      [base, 304],
      [video, 222],
    ])) {
      if (num(line[3]) !== count || num(line[1]) + num(line[2]) !== count)
        throw new ReadError('inconsistent DM-15 revision total');
    }
    return {
      passed: num(base[1]) + num(video[1]),
      failed: num(base[2]) + num(video[2]),
      total: num(base[3]) + num(video[3]),
    };
  },
  // DM-16: "PASSED 575 of 575" (with " — N FAILED" when any fail)
  dm16: (text) => {
    only(text, /^PASSED .*$/gm);
    only(text, /^DM-16 1\.3:.*$/gm);
    const base = only(text, /^PASSED (\d+) of (\d+)(?: — (\d+) FAILED)?$/gm);
    const review = only(text, /^DM-16 1\.3: (\d+) passed, (\d+) failed, (\d+) assertions$/gm);
    const failures = num(base[3] ?? '0');
    if (
      review.index <= base.index ||
      num(base[2]) !== 575 ||
      num(base[1]) + failures !== 575 ||
      num(review[3]) !== 67 ||
      num(review[1]) + num(review[2]) !== 67
    )
      throw new ReadError('inconsistent DM-16 revision total');
    return {
      passed: num(base[1]) + num(review[1]),
      failed: failures + num(review[2]),
      total: num(base[2]) + num(review[3]),
    };
  },
};

/** @type {Record<string, keyof typeof READERS>} */
const FORMAT = {
  'DM-00': 'dm00',
  'DM-01': 'notice',
  'DM-02': 'notice',
  'DM-03': 'notice',
  'DM-04': 'notice',
  'DM-05': 'notice',
  'DM-06': 'assertionsPassedFailed',
  'DM-07': 'assertionsPassedFailed',
  'DM-08': 'passedFailedTotal',
  'DM-09': 'passedFailedTotal',
  'DM-10': 'dm10',
  'DM-11': 'passedFailedTotal',
  'DM-12': 'dm12',
  'DM-13': 'dm13',
  'DM-14': 'dm14',
  'DM-15': 'dm15',
  'DM-16': 'dm16',
  'DM-17': 'dm17',
  'DM-17-merkle': 'merkle',
  'DM-18': 'dm18',
};

/**
 * @param {string} folder
 * @param {string} suite
 * @returns {Promise<{ suite: string, expected: number, result?: Result, problem?: string }>}
 */
async function readOne(folder, suite) {
  const expected = EXPECTED[suite];
  const format = FORMAT[suite];
  if (expected === undefined || format === undefined)
    return { suite, expected: 0, problem: 'unknown suite' };
  let text;
  try {
    text = await readFile(path.join(folder, `${suite}.txt`), 'utf8');
  } catch {
    return { suite, expected, problem: 'no output file' };
  }
  try {
    const result = READERS[format]?.(text.replace(/\r\n/g, '\n'));
    if (result === undefined) return { suite, expected, problem: 'no reader' };
    if (result.failed > 0)
      return { suite, expected, result, problem: `${String(result.failed)} failing` };
    if (result.total !== expected) {
      return {
        suite,
        expected,
        result,
        problem: `total ${String(result.total)}, stated ${String(expected)}`,
      };
    }
    return { suite, expected, result };
  } catch (error) {
    if (error instanceof ReadError) return { suite, expected, problem: error.message };
    throw error;
  }
}

async function main() {
  const [folder, ...args] = process.argv.slice(2);
  if (folder === undefined || args.length === 0) {
    process.stderr.write(
      'usage: read-suite-results.mjs <output-folder> <suite>... | --pg | --mongo | --all\n',
    );
    process.exitCode = 2;
    return;
  }
  /** @type {string[]} */
  const suites = args.flatMap((a) => {
    if (a === '--pg') return PG_SUITES;
    if (a === '--mongo') return MONGO_SUITES;
    if (a === '--all') return Object.keys(EXPECTED);
    return [a];
  });

  const rows = await Promise.all(suites.map((s) => readOne(folder, s)));
  const lines = [
    '| Suite | Stated | Total | Passed | Failed | Verdict |',
    '|---|---|---|---|---|---|',
    ...rows.map((r) => {
      const t = r.result;
      const cells = t ? [t.total, t.passed, t.failed].map(String) : ['–', '–', '–'];
      return `| ${r.suite} | ${String(r.expected)} | ${cells.join(' | ')} | ${r.problem ? `FAIL: ${r.problem}` : 'pass'} |`;
    }),
  ];
  const bad = rows.filter((r) => r.problem !== undefined).length;
  lines.push(
    '',
    bad === 0
      ? `All ${String(rows.length)} suites pass at their stated totals.`
      : `${String(bad)} of ${String(rows.length)} suites FAIL.`,
  );
  const report = `${lines.join('\n')}\n`;
  process.stdout.write(report);
  const summary = process.env['GITHUB_STEP_SUMMARY'];
  if (summary) await appendFile(summary, `### Data-model suites (${folder})\n\n${report}\n`);
  if (bad > 0) process.exitCode = 1;
}

await main();
