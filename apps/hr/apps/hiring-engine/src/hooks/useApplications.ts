/**
 * TanStack Query hooks over the applications endpoints (via `@artpark/api-client`).
 *
 * Per CLAUDE.md: server state lives in TanStack Query — no useEffect fetching. Errors are RETURNED by
 * the client (`ApiResult`), so each hook throws on `!result.ok` to feed Query's error channel. The
 * FIT breakdown these return is rendered VERBATIM by the UI (invariant #3) — nothing here recomputes
 * a score. As of 2.C.1 these are the REAL server endpoints (the applications MSW mocks are removed).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Role,
  ApplicationWithCandidate,
  ApplicationStatus,
  Application,
  ApplicationDecision,
  SuggestedMatch,
  CandidateNarrative,
  CandidateSignals,
  CandidateFlag,
  PipelineBoard,
  PipelineStage,
} from '@artpark/shared-types';
import { apiClient, API_BASE_URL, getAuthToken } from '../lib/apiClient.js';

type Sort = 'fit' | 'recent';

const roleKey = (roleId: string) => ['role', roleId] as const;
const roleAppsKey = (roleId: string, sort: Sort) => ['role', roleId, 'applications', sort] as const;
const suggestedKey = (roleId: string) => ['role', roleId, 'suggested-matches'] as const;
const pipelineKey = (roleId: string) => ['role', roleId, 'pipeline'] as const;

/**
 * Download a role's applicants export (GET /roles/{id}/applications/export): a .zip with the Excel
 * workbook + résumé files. A binary, Bearer-authenticated response, so it's a raw fetch → blob → a
 * temporary <a download> click (the typed client only parses JSON).
 */
export function useExportRoleApplications() {
  return useMutation<void, Error, { roleId: string; roleTitle: string }>({
    mutationFn: async ({ roleId, roleTitle }) => {
      const res = await fetch(
        `${API_BASE_URL}/roles/${encodeURIComponent(roleId)}/applications/export`,
        {
          headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${
        roleTitle
          .replace(/[^\w .()-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || 'role'
      } - applicants.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
  });
}

/** A single role (HR view), by id. Backs the RoleDetail header. */
export function useRole(roleId: string | null) {
  return useQuery<Role>({
    queryKey: roleKey(roleId ?? ''),
    enabled: roleId !== null,
    queryFn: async () => {
      const res = await apiClient.GET('/roles/{roleId}', {
        params: { path: { roleId: roleId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * A role's applications, FIT-ranked (default `sort=fit`). The server ranks highest-FIT first and
 * pushes profile-incomplete quick-apply rows below every scored one — we render that order as-is.
 */
export function useRoleApplications(roleId: string | null, sort: Sort = 'fit') {
  return useQuery<ApplicationWithCandidate[]>({
    queryKey: roleAppsKey(roleId ?? '', sort),
    enabled: roleId !== null,
    queryFn: async () => {
      const res = await apiClient.GET('/roles/{roleId}/applications', {
        params: { path: { roleId: roleId as string }, query: { sort } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * ALL applications across every role, FIT-ranked + paginated (CS2.6). Backs the global HR
 * Applications-Received page. Optional role/status filters. The server pages + ranks; the page groups
 * the returned items by role for display. Rendered order/scores are verbatim (invariant #3).
 */
export function useAllApplications(opts: {
  roleId?: string;
  status?: ApplicationStatus;
  sort?: Sort;
  limit?: number;
  offset?: number;
}) {
  const { roleId, status, sort = 'fit', limit = 100, offset = 0 } = opts;
  return useQuery<{ items: ApplicationWithCandidate[]; total: number }>({
    queryKey: ['applications', 'all', { roleId, status, sort, limit, offset }] as const,
    queryFn: async () => {
      const res = await apiClient.GET('/applications', {
        params: {
          query: {
            sort,
            limit,
            offset,
            ...(roleId ? { roleId } : {}),
            ...(status ? { status } : {}),
          },
        },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * Suggested pool matches for a role (2.C.2b): pool candidates scoring ≥70 who have NOT applied,
 * ranked highest-first, each with the full breakdown. hide-from is enforced server-side. The UI
 * renders the API order + scores verbatim (invariant #3). Only fetched when the tab is active.
 */
export function useSuggestedMatches(roleId: string | null, enabled = true) {
  return useQuery<SuggestedMatch[]>({
    queryKey: suggestedKey(roleId ?? ''),
    enabled: roleId !== null && enabled,
    queryFn: async () => {
      const res = await apiClient.GET('/roles/{roleId}/suggested-matches', {
        params: { path: { roleId: roleId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * The recruiter-facing "why this candidate fits" narrative for the CandidateModal AI summary (WS2
 * step 6). POSTs to the narrative endpoint (the server generates via the LLM or falls back to the
 * template — the UI just renders `narrative` + `source`, never an error to the user). Cached by the
 * server per (candidate, role, version); the query is disabled until the modal opens on a real pair.
 */
export function useCandidateNarrative(roleId: string | null, candidateId: string | null) {
  return useQuery<CandidateNarrative>({
    queryKey: ['narrative', roleId ?? '', candidateId ?? ''],
    enabled: roleId !== null && candidateId !== null,
    staleTime: Infinity, // the server caches; don't re-request on remount within a session
    retry: false,
    queryFn: async () => {
      const res = await apiClient.POST('/roles/{roleId}/candidates/{candidateId}/narrative', {
        params: { path: { roleId: roleId as string, candidateId: candidateId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * Candidate SIGNALS (A4) — evidence-backed observations BEYOND the FIT score, for the HR Signals panel.
 * Auto-loaded (no body) when the modal opens on a real candidate; the server caches per (candidate,
 * version) and returns an empty `unavailable` set when the LLM is off (never an error). Signals never
 * affect the score. The paste-LinkedIn re-analysis is a separate mutation (`useAnalyzeLinkedin`).
 */
export function useCandidateSignals(candidateId: string | null) {
  return useQuery<CandidateSignals>({
    queryKey: ['signals', candidateId ?? ''],
    enabled: candidateId !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const res = await apiClient.POST('/candidates/{candidateId}/signals', {
        params: { path: { candidateId: candidateId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * The AI résumé-contradiction flag (TASK 4). Lazy, fallback-safe (`{ flag: null }` on any failure), never
 * affects the score. Fetched when the modal opens; merged with the deterministic flags in FlagsPanel.
 */
export function useResumeCheck(candidateId: string | null) {
  return useQuery<{ flag: CandidateFlag | null }>({
    queryKey: ['resume-check', candidateId ?? ''],
    enabled: candidateId !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const res = await apiClient.POST('/candidates/{candidateId}/resume-check', {
        params: { path: { candidateId: candidateId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * Run the signal analysis over HR-PASTED LinkedIn content on demand. A mutation (not cached server-side)
 * — the recruiter pastes text they copied and gets signals labelled as HR-supplied. Never scrapes.
 */
export function useAnalyzeLinkedin() {
  return useMutation<CandidateSignals, Error, { candidateId: string; linkedinText: string }>({
    mutationFn: async ({ candidateId, linkedinText }) => {
      const res = await apiClient.POST('/candidates/{candidateId}/signals', {
        params: { path: { candidateId } },
        body: { linkedinText },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * HR decision (shortlist / reject / review). On success we invalidate the role's application lists
 * (both sorts) + the role + the dashboard so counts/order refresh. The server fires the automated
 * candidate email on a real transition — the UI never sends mail itself.
 */
export function useDecideApplication(roleId: string | null) {
  const qc = useQueryClient();
  return useMutation<Application, Error, { applicationId: string; body: ApplicationDecision }>({
    mutationFn: async ({ applicationId, body }) => {
      const res = await apiClient.PATCH('/applications/{applicationId}', {
        params: { path: { applicationId } },
        body,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      if (roleId !== null) {
        void qc.invalidateQueries({ queryKey: ['role', roleId] });
      }
      void qc.invalidateQueries({ queryKey: ['dashboard', 'stats'] });
    },
  });
}

/**
 * A role's PipelineBoard (3.C.1): one column per v1 stage with counts + applications, from
 * `GET /roles/:id/pipeline`. Keyed under `['role', roleId, 'pipeline']` so it shares the role's
 * invalidation namespace with the Applications list — a decision or a stage move refreshes both, so
 * the board and the Applications tab always agree (invariant #3: the UI renders the API's state).
 */
export function usePipelineBoard(roleId: string | null) {
  return useQuery<PipelineBoard>({
    queryKey: pipelineKey(roleId ?? ''),
    enabled: roleId !== null,
    queryFn: async () => {
      const res = await apiClient.GET('/roles/{roleId}/pipeline', {
        params: { path: { roleId: roleId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * Move an application to a pipeline stage (3.C.1). On success we invalidate the whole role namespace
 * (`['role', roleId]` → covers the board AND both Applications sorts) + the dashboard, so every view
 * of this role agrees. The server keeps status↔stage in sync and fires the candidate email on a real
 * status transition — the UI never sends mail or recomputes state.
 */
export function useMovePipelineStage(roleId: string | null) {
  const qc = useQueryClient();
  return useMutation<Application, Error, { applicationId: string; toStage: PipelineStage }>({
    mutationFn: async ({ applicationId, toStage }) => {
      const res = await apiClient.POST('/applications/{applicationId}/pipeline', {
        params: { path: { applicationId } },
        body: { toStage },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      if (roleId !== null) {
        void qc.invalidateQueries({ queryKey: ['role', roleId] });
      }
      void qc.invalidateQueries({ queryKey: ['dashboard', 'stats'] });
    },
  });
}
