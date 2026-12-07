/**
 * App bootstrap: mounts React with a TanStack Query provider and the HR auth provider. As of 3.A.2
 * the dev app talks ENTIRELY to the real API on :4000 — every endpoint (roles, auth, candidates,
 * `/dashboard/*`) is live, so there is no MSW browser worker anymore. MSW remains a TEST-only tool.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './auth/authContext.js';
import { retryOnlyServerErrors } from './lib/apiError.js';
import { App } from './App.js';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    // Never retry a 4xx (a 403/404 won't succeed on retry — that was the "8× 403" storm); retry a
    // transport/5xx once. Mutations never retry (a failed write should surface immediately).
    queries: { retry: retryOnlyServerErrors, refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
});

function mount(): void {
  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('#root not found');
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

mount();
