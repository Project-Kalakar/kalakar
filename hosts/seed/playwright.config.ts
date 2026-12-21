import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/journey',
  // One long journey through both consoles, the shop and the hub (decision 0080).
  timeout: 420_000,
  workers: 1,
  outputDir: join(tmpdir(), 'kalakar-admin-journey'),
  use: { baseURL: 'http://localhost:4318', browserName: 'chromium', actionTimeout: 15_000 },
  // The console as it is built and served, not Vite's development server, which bundles on demand
  // and can reload a page under a test. `pnpm build` comes first, as it does for the host.
  webServer: [
    {
      command: 'pnpm --filter @kalakar/web-admin exec node serve.mjs',
      stdout: 'pipe',
      url: 'http://localhost:4318',
      env: { PORT: '4318', KALAKAR_ADMIN_API_TARGET: 'http://127.0.0.1:4317' },
    },
    // The hub console as built (2.17), at its own address, reading the same host's bff-ops.
    {
      command: 'pnpm --filter @kalakar/web-ops exec node serve.mjs',
      stdout: 'pipe',
      url: 'http://localhost:4319',
      env: { PORT: '4319', KALAKAR_OPS_API_TARGET: 'http://127.0.0.1:4317' },
    },
    // The buyer site as built (1.52), reading the same host's buyer BFF.
    {
      command:
        'pnpm --filter @kalakar/web-buyer exec node next-run.mjs start --hostname 127.0.0.1 --port 4320',
      stdout: 'pipe',
      url: 'http://127.0.0.1:4320/favicon.svg',
      env: { BUYER_API_ORIGIN: 'http://127.0.0.1:4317' },
    },
  ],
});
