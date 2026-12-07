import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// ARTPARK Hiring Engine (HR portal) — dev server on :5174 per CLAUDE.md.
// The app calls the API with an ABSOLUTE base URL (http://localhost:4000/api/v1 — see
// src/lib/apiClient.ts; absolute is required for MSW + node-fetch in tests), so a Vite `/api` proxy
// would never fire. Cross-origin :5174 → :4000 works because the Express server allows this origin
// via CORS (server config.CORS_ORIGINS). The talent app (:5173) reaches the API the same way.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
  },
});
