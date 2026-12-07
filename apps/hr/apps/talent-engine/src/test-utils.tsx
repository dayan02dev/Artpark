import { render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { AuthProvider } from './auth/AuthContext';

/**
 * Render a component inside the app's real providers (a fresh QueryClient with retries off, the
 * AuthProvider, and a MemoryRouter). MSW intercepts the network in vitest.setup.ts, so components
 * exercise the same query/client path they use in the browser.
 */
export function renderApp(
  ui: ReactElement,
  { route = '/', state }: { route?: string; state?: unknown } = {},
): RenderResult {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // `state` lets a test seed location.state (e.g. the `from` role carried into the profile wizard).
  const entry = state === undefined ? route : { pathname: route, state };
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter
          initialEntries={[entry]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          {ui}
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}
