/**
 * TanStack Query hooks over the candidate profile endpoints (the 6-step wizard + go-live).
 *
 * Per CLAUDE.md: server state lives in TanStack Query — no useEffect fetching. Errors are RETURNED by
 * the client (`ApiResult`); each hook throws on `!result.ok` to feed Query's error channel. The wizard
 * autosaves per step via the real `PATCH /candidates/me/steps/{step}` — parsed résumé data is only
 * persisted after the candidate confirms on screen (invariant #4), never auto-submitted by these hooks.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CandidateProfile,
  CandidateDraftCreate,
  MatchedRole,
  ParsedResumeResult,
  ProjectFile,
} from '@artpark/shared-types';
import { api } from './apiClient';

export const myProfileKey = ['candidate', 'me'] as const;

/** The caller's own profile (or a 404 → treated as "no profile yet" by the caller via `isNotFound`). */
export function useMyProfile(enabled = true) {
  return useQuery<CandidateProfile | null>({
    queryKey: myProfileKey,
    enabled,
    retry: false,
    queryFn: async () => {
      const res = await api.GET('/candidates/me');
      if (res.ok) return res.data;
      // A 404 means the signed-in candidate has no profile row yet — a normal "start the wizard" state,
      // not an error. Surface it as null; any other failure throws to Query's error channel.
      if (res.status === 404) return null;
      throw new Error(res.error.message);
    },
  });
}

/** Start (or complete) the draft: records DPDP consent + optional identity on the sign-in-minted shell. */
export function useCreateDraft() {
  const qc = useQueryClient();
  return useMutation<CandidateProfile, Error, CandidateDraftCreate>({
    mutationFn: async (bodyInput) => {
      const res = await api.POST('/candidates', { body: bodyInput });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: (data) => qc.setQueryData(myProfileKey, data),
  });
}

/** Autosave one wizard step (1–6). The body is that step's fields only; the server validates per step. */
export function usePatchStep() {
  const qc = useQueryClient();
  return useMutation<CandidateProfile, Error, { step: number; body: Record<string, unknown> }>({
    mutationFn: async ({ step, body: stepBody }) => {
      const res = await api.PATCH('/candidates/me/steps/{step}', {
        params: { path: { step } },
        body: stepBody,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: (data) => qc.setQueryData(myProfileKey, data),
  });
}

/**
 * Parse an uploaded résumé (PDF/DOCX) into structured fields for the step-4 confirm screen (PRE.3).
 * NEVER auto-saved (invariant #4) — the result pre-fills the editable confirm UI; only Continue (a
 * PATCH steps/4) persists what the candidate approved. The file is sent as multipart FormData, which
 * openapi-fetch serializes without a JSON Content-Type.
 */
export function useParseResumeFile() {
  return useMutation<ParsedResumeResult, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      const res = await api.POST('/candidates/me/resume/parse', {
        body: form as unknown as never,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/** Parse pasted résumé/profile TEXT into structured fields (PRE.3/PRE.4). Same confirm-only contract. */
export function useParseResumeText() {
  return useMutation<ParsedResumeResult, Error, string>({
    mutationFn: async (text) => {
      const res = await api.POST('/candidates/me/resume/parse-text', { body: { text } });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/** Upload a project file (PRE.6). Returns the stored ProjectFile metadata the caller adds to the
 *  profile's projectFiles via the step-6 PATCH. Sent as multipart FormData. */
export function useUploadProjectFile() {
  return useMutation<ProjectFile, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      const res = await api.POST('/candidates/me/projects/upload', {
        body: form as unknown as never,
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

export const matchedRolesKey = ['roles', 'matched'] as const;

/**
 * The caller's FIT-sorted live roles (GET /roles/matched) — each with the 9-dim breakdown + top "why
 * this matches you" reasons. Only fetched when `enabled` (a signed-in candidate with a live profile);
 * anonymous / draft candidates use the public Browse instead. The UI renders the API order + reasons
 * verbatim (invariant #3).
 */
export function useMatchedRoles(enabled: boolean) {
  return useQuery<MatchedRole[]>({
    queryKey: matchedRolesKey,
    enabled,
    queryFn: async () => {
      const res = await api.GET('/roles/matched');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/** "Make my profile live": validate, derive families + cultureFit, stamp version, flip to live. */
export function useGoLive() {
  const qc = useQueryClient();
  return useMutation<CandidateProfile, Error, void>({
    mutationFn: async () => {
      const res = await api.POST('/candidates/me/go-live');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: (data) => {
      qc.setQueryData(myProfileKey, data);
      // Live profile changes what Browse shows (public → matched) and unlocks apply-with-profile.
      void qc.invalidateQueries({ queryKey: ['roles', 'matched'] });
    },
  });
}
