import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { OutboxMessage } from '@artpark/shared-types';
import { api } from './apiClient';

/**
 * The dev-only mock-email outbox (3.B.1): GET /ops/outbox. Backs the DevOutbox viewer so every
 * automated email (application confirm / shortlisted / rejection / OTP metadata) is inspectable in a
 * demo. The server gates this to dev (404 in production, and OTP bodies are redacted server-side).
 * A short poll interval keeps the viewer fresh as decisions fire during a demo.
 */
export function useOutbox(enabled = true): UseQueryResult<OutboxMessage[]> {
  return useQuery({
    queryKey: ['dev', 'outbox'],
    enabled,
    refetchInterval: 5000,
    queryFn: async (): Promise<OutboxMessage[]> => {
      const res = await api.GET('/ops/outbox');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}
