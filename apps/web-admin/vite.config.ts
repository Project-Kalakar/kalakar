import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const api = {
  target: process.env['KALAKAR_ADMIN_API_TARGET'] ?? 'http://127.0.0.1:3000',
};

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { conditions: ['kalakar-source', 'module', 'browser', 'development|production'] },
  server: { host: 'localhost', proxy: { '/api/admin': api } },
  preview: { host: 'localhost', proxy: { '/api/admin': api } },
});
