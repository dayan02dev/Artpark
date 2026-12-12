import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { PublicRole } from '@artpark/shared-types';
import { api } from './apiClient';

/**
 * Read-only queries over the public roles endpoints (/public/roles, /public/roles/{id}). No auth
 * required — these back the public Browse + JobDetail screens. The UI renders exactly what the API
 * returns; no client-side score/derivation beyond presentation labels (see roleView.ts).
 */

export interface PublicRolesPage {
  items: PublicRole[];
  total: number;
}

export function usePublicRoles(): UseQueryResult<PublicRolesPage> {
  return useQuery({
    queryKey: ['public-roles'],
    queryFn: async (): Promise<PublicRolesPage> => {
      // The endpoint pages at 20 by default; ask for its maximum so Browse lists every live role.
      const res = await api.GET('/public/roles', { params: { query: { limit: 100 } } });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

export function usePublicRole(roleId: string | undefined): UseQueryResult<PublicRole> {
  return useQuery({
    queryKey: ['public-role', roleId],
    enabled: Boolean(roleId),
    queryFn: async (): Promise<PublicRole> => {
      const res = await api.GET('/public/roles/{roleId}', {
        params: { path: { roleId: roleId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}
