import { QueryClient } from '@tanstack/react-query';

// Single app-wide TanStack Query client. Server state only — no useEffect fetching anywhere.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
