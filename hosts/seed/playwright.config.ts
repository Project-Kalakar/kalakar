import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/journey',
  timeout: 240_000,
  workers: 1,
  outputDir: join(tmpdir(), 'kalakar-admin-journey'),
  use: { baseURL: 'http://localhost:4318', browserName: 'chromium', actionTimeout: 15_000 },
  webServer: {
    command: 'pnpm --filter @kalakar/web-admin dev --port 4318 --strictPort',
    url: 'http://localhost:4318',
    env: { KALAKAR_ADMIN_API_TARGET: 'http://127.0.0.1:4317' },
  },
});
