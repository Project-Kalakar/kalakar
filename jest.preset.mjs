// Jest settings shared by every workspace package (plan §B2). Each package's jest.config.mjs
// re-exports this; its scripts run Jest with `node --experimental-vm-modules`, which is what
// Jest's ES-module support needs on Node.
//
// ts-jest only strips types here (isolatedModules); `pnpm typecheck` does the type checking.
import { fileURLToPath } from 'node:url';

/** @type {import('jest').Config} */
const preset = {
  testEnvironment: 'node',
  // Workspace packages resolve to their TypeScript source, so no build is needed to test.
  testEnvironmentOptions: {
    customExportConditions: ['kalakar-source', 'node', 'node-addons'],
  },
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        useESM: true,
        tsconfig: fileURLToPath(new URL('./tsconfig.nest.json', import.meta.url)),
        diagnostics: false,
      },
    ],
  },
};

export default preset;
