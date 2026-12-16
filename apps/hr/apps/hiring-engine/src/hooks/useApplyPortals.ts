/**
 * The apply.artpark.in staff portals (leadership, reviewer, admin, jury, founder) the signed-in member
 * can also open — `GET /auth/apply-portals`, for the TopBar role switcher.
 */
import { useQuery } from '@tanstack/react-query';
import type { ApplyPortals } from '@artpark/shared-types';
import { apiClient } from '../lib/apiClient.js';

export function useApplyPortals(userId: string | undefined) {
  return useQuery<ApplyPortals['roles']>({
    queryKey: ['auth', 'apply-portals', userId],
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await apiClient.GET('/auth/apply-portals');
      if (!res.ok) throw new Error(res.error.message);
      return res.data.roles;
    },
  });
}
