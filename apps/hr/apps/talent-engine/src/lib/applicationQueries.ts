import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import type { Application, ApplicationCreate } from '@artpark/shared-types';
import { api } from './apiClient';

const myApplicationsKey = ['applications', 'me'] as const;

/**
 * Authenticated apply-with-profile (2.B.4): POST /applications with just the roleId — the server
 * snapshots the caller's live profile and computes a REAL FIT breakdown. Returns the created
 * Application (with the genuine score). On success we invalidate MyApplications so the new row shows.
 */
export function useCreateApplication(): UseMutationResult<Application, Error, ApplicationCreate> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ApplicationCreate): Promise<Application> => {
      const res = await api.POST('/applications', { body: input });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: myApplicationsKey }),
  });
}

/** The caller's own applications with current status (GET /applications/me) — backs MyApplications. */
export function useMyApplications(enabled = true): UseQueryResult<Application[]> {
  return useQuery({
    queryKey: myApplicationsKey,
    enabled,
    queryFn: async (): Promise<Application[]> => {
      const res = await api.GET('/applications/me');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}
