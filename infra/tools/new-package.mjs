// Writes the standard files of a workspace package (package.json, the tsconfigs, jest.config.mjs)
// so that every package is laid out the same way. It never overwrites an existing file.
//
//   pnpm exec node infra/tools/new-package.mjs [--integration] packages/ids [dependency ...]
//
// Dependencies are other workspace packages, for example `ids money`.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const withIntegration = args.includes('--integration');
const [folder, ...deps] = args.filter((a) => a !== '--integration');
if (folder === undefined)
  throw new Error('usage: new-package.mjs [--integration] <folder> [dependency ...]');
const up = path.posix.relative(folder, '.');
const kind = folder.split('/')[0];
const base = path.posix.basename(folder);
// services/README.md and hosts/README.md fix these names.
const prefixes = { services: 'svc-', engines: 'eng-', hosts: 'host-' };
const prefix = Object.entries(prefixes).find(([k]) => k === kind)?.[1] ?? '';
const name = `@kalakar/${prefix}${base}`;
const nest = kind !== 'packages';
const jest = `node --experimental-vm-modules ${up}/node_modules/jest/bin/jest.js`;

/** @type {Record<string, unknown>} */
const files = {
  'package.json': {
    name,
    version: '0.0.0',
    private: true,
    type: 'module',
    exports: {
      '.': {
        'kalakar-source': './src/index.ts',
        types: './dist/index.d.ts',
        default: './dist/index.js',
      },
    },
    scripts: {
      build: 'tsc -b tsconfig.build.json',
      typecheck: 'tsc -p tsconfig.json',
      test: `${jest} tests/unit`,
      ...(withIntegration ? { 'test:integration': `${jest} --runInBand tests/integration` } : {}),
    },
    ...(deps.length === 0
      ? {}
      : { dependencies: Object.fromEntries(deps.map((d) => [`@kalakar/${d}`, 'workspace:*'])) }),
  },
  'tsconfig.json': {
    extends: `${up}/${nest ? 'tsconfig.nest.json' : 'tsconfig.node.json'}`,
    compilerOptions: { noEmit: true, allowJs: true },
    include: ['src', 'tests', 'jest.config.mjs'],
  },
  'tsconfig.build.json': {
    extends: `${up}/tsconfig.build.json`,
    compilerOptions: {
      rootDir: 'src',
      outDir: 'dist',
      ...(nest ? { experimentalDecorators: true, emitDecoratorMetadata: true } : {}),
    },
    include: ['src'],
    references: deps.map((d) => ({ path: `${up}/packages/${d}/tsconfig.build.json` })),
  },
};
await mkdir(path.join(folder, 'src'), { recursive: true });
for (const [file, body] of Object.entries(files)) {
  const target = path.join(folder, file);
  if (!existsSync(target)) await writeFile(target, `${JSON.stringify(body, null, 2)}\n`);
}
const jestConfig = path.join(folder, 'jest.config.mjs');
if (!existsSync(jestConfig)) {
  await writeFile(jestConfig, `export { default } from '${up}/jest.preset.mjs';\n`);
}
