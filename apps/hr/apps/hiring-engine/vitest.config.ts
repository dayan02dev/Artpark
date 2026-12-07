import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Vitest project for the Hiring Engine. Picked up by the root `projects: ['apps/*', ...]` glob,
// so `vitest run` at the repo root runs these too. jsdom + RTL for component tests; a setup file
// wires jest-dom matchers and the MSW `setupServer` node request interceptor.
export default defineConfig({
  plugins: [react()],
  test: {
    name: 'hiring-engine',
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
