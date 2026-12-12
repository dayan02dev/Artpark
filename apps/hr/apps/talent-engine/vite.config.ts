/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

// Talent Engine SPA. Dev server on :5173 (the candidate app; hiring takes :5174). The API base
// URL is read at runtime from VITE_API_BASE_URL (see .env.example) and defaults to the api-client's
// http://localhost:4000/api/v1 when unset. PostCSS is configured inline (rather than a standalone
// postcss.config.js) so the whole build config stays in the type-checked TS graph.
export default defineConfig({
  // Served at www.artpark.in/careers/ (artpark.in proxies /careers/* to this app's Vercel project), so
  // every asset URL and route lives under /careers/, and the build lands in dist/careers/.
  base: '/careers/',
  build: { outDir: 'dist/careers' },
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    css: false,
  },
});
