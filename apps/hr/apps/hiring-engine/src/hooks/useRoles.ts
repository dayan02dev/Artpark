/**
 * TanStack Query hooks over the roles + dashboard endpoints (via `@artpark/api-client`).
 *
 * Per CLAUDE.md: server state lives in TanStack Query — no useEffect fetching. Errors are RETURNED
 * by the client (`ApiResult`), so each hook throws on `!result.ok` to feed Query's error channel.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Role,
  RoleCreate,
  RoleUpdate,
  RoleStatus,
  RoleTransition,
  PublishRequest,
  PublishResult,
  DashboardStats,
  FitConfig,
  DraftedSkills,
  GeneratedJd,
  RoleSubmitRequest,
  RoleApprovalRound,
} from '@artpark/shared-types';
import { apiClient, API_BASE_URL, getAuthToken } from '../lib/apiClient.js';

const rolesKey = (status?: RoleStatus) => ['roles', status ?? 'all'] as const;
const statsKey = ['dashboard', 'stats'] as const;

/**
 * The read-only FIT config (3.C.2) — the frozen v1 weights/threshold behind the SettingsPage. Static
 * for a running server (the config is frozen), so it never goes stale within a session. The UI renders
 * it for transparency only — it never recomputes a score (invariant #3).
 */
export function useFitConfig() {
  return useQuery<FitConfig>({
    queryKey: ['fit', 'config'],
    staleTime: Infinity,
    queryFn: async () => {
      const res = await apiClient.GET('/fit/config');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

export function useDashboardStats() {
  return useQuery<DashboardStats>({
    queryKey: statsKey,
    queryFn: async () => {
      const res = await apiClient.GET('/dashboard/stats');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

export function useRoles(status?: RoleStatus) {
  return useQuery<Role[]>({
    queryKey: rolesKey(status),
    queryFn: async () => {
      const res = await apiClient.GET('/roles', {
        params: { query: status ? { status } : {} },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data.items;
    },
  });
}

export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation<Role, Error, RoleCreate>({
    mutationFn: async (body) => {
      const res = await apiClient.POST('/roles', { body });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: statsKey });
    },
  });
}

/**
 * Auto-draft role skills from the JD (V3.1). LLM (or keyword fallback) → `{ requiredSkills,
 * niceToHaveSkills, source }` for the PostRole form to pre-fill. Nothing is saved — HR edits/confirms.
 */
type DraftSkillsBody = {
  title?: string | undefined;
  jobFamily?: RoleCreate['jobFamily'] | undefined;
  jd: NonNullable<RoleCreate['jd']>;
};

export function useDraftRoleSkills() {
  return useMutation<DraftedSkills, Error, DraftSkillsBody>({
    mutationFn: async (body) => {
      // openapi-fetch's body type is stricter than our loose form shape under
      // exactOptionalPropertyTypes; the server validates. A narrow cast keeps the call-site ergonomic.
      const res = await apiClient.POST('/roles/draft-skills', { body: body as never });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * Generate a complete JD from a short prompt (FIN.3). LLM → a structured `GeneratedJd` for the
 * PostRole form to pre-fill. Nothing is saved — HR reviews/edits every field. `source:'unavailable'`
 * (no key / error) means HR fills the form manually.
 */
export function useGenerateJd() {
  return useMutation<GeneratedJd, Error, { prompt: string }>({
    mutationFn: async (body) => {
      const res = await apiClient.POST('/roles/generate-jd', { body });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/**
 * Generate a JD from an UPLOADED document (PDF/DOCX) — the TIR provides an existing JD instead of the
 * AI-from-a-sentence path. Multipart upload, so this uses a raw fetch (the typed client is JSON-only),
 * attaching the Bearer token the same way. Returns the same GeneratedJd shape to pre-fill the form.
 */
export function useGenerateJdFromDoc() {
  return useMutation<GeneratedJd, Error, { file: File }>({
    mutationFn: async ({ file }) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE_URL}/roles/generate-jd/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
        body: form,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? `Could not read the JD document (${res.status})`);
      }
      return (await res.json()) as GeneratedJd;
    },
  });
}

/** Partial-update a role draft (PATCH /roles/{id}). Material edits may revert an approved role (FIN.2). */
export function useUpdateRole() {
  const qc = useQueryClient();
  return useMutation<Role, Error, { roleId: string; body: RoleUpdate }>({
    mutationFn: async ({ roleId, body }) => {
      const res = await apiClient.PATCH('/roles/{roleId}', {
        params: { path: { roleId } },
        body: body as never,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
    },
  });
}

/** HR submits a role to finance for approval with a proposed package (FIN.2). */
export function useSubmitRoleForApproval() {
  const qc = useQueryClient();
  return useMutation<Role, Error, { roleId: string; body: RoleSubmitRequest }>({
    mutationFn: async ({ roleId, body }) => {
      const res = await apiClient.POST('/roles/{roleId}/submit', {
        params: { path: { roleId } },
        body,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
    },
  });
}

/** A role's approval-round history — kept for HR/HM history (the live approver flow was removed 1.18.0). */
export function useRoleApprovals(roleId: string | undefined) {
  return useQuery<RoleApprovalRound[]>({
    queryKey: ['approvals', 'role', roleId],
    enabled: !!roleId,
    queryFn: async () => {
      const res = await apiClient.GET('/roles/{roleId}/approvals', {
        params: { path: { roleId: roleId! } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

export function usePublishRole() {
  const qc = useQueryClient();
  return useMutation<PublishResult, Error, { roleId: string; body: PublishRequest }>({
    mutationFn: async ({ roleId, body }) => {
      const res = await apiClient.POST('/roles/{roleId}/publish', {
        params: { path: { roleId } },
        body,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: statsKey });
    },
  });
}

export function useTransitionRole() {
  const qc = useQueryClient();
  return useMutation<Role, Error, { roleId: string; body: RoleTransition }>({
    mutationFn: async ({ roleId, body }) => {
      const res = await apiClient.POST('/roles/{roleId}/transition', {
        params: { path: { roleId } },
        body,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: statsKey });
    },
  });
}

/** PERMANENTLY delete a role (distinct from the reversible close). Returns 204, no body. */
export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation<void, Error, { roleId: string }>({
    mutationFn: async ({ roleId }) => {
      const res = await apiClient.DELETE('/roles/{roleId}', {
        params: { path: { roleId } },
      });
      if (!res.ok) throw new Error(res.error?.message ?? 'Delete failed');
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: statsKey });
    },
  });
}
