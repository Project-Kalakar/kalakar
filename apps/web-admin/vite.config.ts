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
  build: {
    rolldownOptions: {
      // The service worker (task 1.76) is served at /sw.js, unhashed, so the page can find it.
      input: { main: 'index.html', sw: 'src/sw.ts' },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
