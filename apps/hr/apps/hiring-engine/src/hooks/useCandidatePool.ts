/**
 * TanStack Query hook over the HR candidate-pool endpoint (2.C.3) — GET /candidates
 * (`searchCandidatePool`). Server state lives in Query (no useEffect fetching, per CLAUDE.md); the
 * server applies hide-from + all filters and returns a redacted `CandidateSummary[]` plus a `total`.
 * The UI renders that set verbatim (it never re-filters for correctness — the API is the source of
 * truth for who is visible). Filters are part of the query key so a filter change refetches.
 */
import { useQuery } from '@tanstack/react-query';
import type { CandidateSummary, JobFamily, SearchStatus } from '@artpark/shared-types';
import { apiClient } from '../lib/apiClient.js';

export interface PoolFilters {
  q?: string;
  jobFamily?: JobFamily;
  searchStatus?: SearchStatus;
  limit?: number;
  offset?: number;
}

export interface PoolPage {
  items: CandidateSummary[];
  total: number;
}

const poolKey = (f: PoolFilters) =>
  [
    'candidate-pool',
    f.q ?? '',
    f.jobFamily ?? '',
    f.searchStatus ?? '',
    f.limit ?? 0,
    f.offset ?? 0,
  ] as const;

/** Search the candidate pool (HR). `keepPreviousData` keeps the grid stable while a new filter loads. */
export function useCandidatePool(filters: PoolFilters) {
  return useQuery<PoolPage>({
    queryKey: poolKey(filters),
    queryFn: async () => {
      const res = await apiClient.GET('/candidates', {
        params: {
          query: {
            ...(filters.q ? { q: filters.q } : {}),
            ...(filters.jobFamily ? { jobFamily: filters.jobFamily } : {}),
            ...(filters.searchStatus ? { searchStatus: filters.searchStatus } : {}),
            ...(filters.limit !== undefined ? { limit: filters.limit } : {}),
            ...(filters.offset !== undefined ? { offset: filters.offset } : {}),
          },
        },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}
