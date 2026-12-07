/**
 * Test helper — renders a component inside the TanStack Query + HR-auth providers. Each render gets
 * a fresh QueryClient with retries off so error states surface immediately. Defaults to a
 * signed-in HR user; pass `user: null` to test the sign-in gate.
 */
import type { ReactElement } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, HR_USER, type AuthUser } from '../auth/authContext.js';

interface Options {
  user?: AuthUser | null;
}

export function renderWithProviders(
  ui: ReactElement,
  { user = HR_USER }: Options = {},
): RenderResult {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider initialUser={user}>{ui}</AuthProvider>
    </QueryClientProvider>,
  );
}
