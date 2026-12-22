import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  // The API serves ../public as static files, so one deploy carries both.
  build: { outDir: '../public', emptyOutDir: true },
  // `npm run web:dev` next to `npm run start:dev`.
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
