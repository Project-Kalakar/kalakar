import { defineConfig } from 'vite';

// The hub console (tasks 2.17 to 2.21). Its one door is bff-ops at /api/ops, on the same origin as
// its cookies require (decisions 0025, 0078): the seed host in development, the proxy at deploy.
const api = {
  target: process.env['KALAKAR_OPS_API_TARGET'] ?? 'http://127.0.0.1:3000',
};

export default defineConfig({
  resolve: { conditions: ['kalakar-source', 'module', 'browser', 'development|production'] },
  server: { host: 'localhost', port: 5174, proxy: { '/api/ops': api } },
  preview: { host: 'localhost', port: 4174, proxy: { '/api/ops': api } },
});
