/**
 * TanStack Query hooks over the candidate-comments endpoints (contract 1.14.0) — the HR "feedback"
 * feature. Per CLAUDE.md, server state lives in Query (no useEffect fetching); the api-client returns
 * errors on the result, so each hook throws on `!res.ok` to feed Query's error channel. Comments are
 * scoped to a candidate, so they key on the candidate id and every mutation invalidates that key.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CandidateComment, InterviewRatings } from '@artpark/shared-types';
import { apiClient } from '../lib/apiClient.js';

const commentsKey = (candidateId: string) => ['candidate', candidateId, 'comments'] as const;

/** A candidate's internal staff comments, newest first. Fetched when the modal opens on a candidate. */
export function useCandidateComments(candidateId: string | null) {
  return useQuery<CandidateComment[]>({
    queryKey: commentsKey(candidateId ?? ''),
    enabled: candidateId !== null,
    queryFn: async () => {
      const res = await apiClient.GET('/candidates/{candidateId}/comments', {
        params: { path: { candidateId: candidateId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data.items;
    },
  });
}

/** Post a comment on a candidate, optionally with an interview scorecard. Refreshes the list. */
export function usePostComment(candidateId: string | null) {
  const qc = useQueryClient();
  return useMutation<CandidateComment, Error, { body: string; ratings?: InterviewRatings }>({
    mutationFn: async ({ body, ratings }) => {
      const res = await apiClient.POST('/candidates/{candidateId}/comments', {
        params: { path: { candidateId: candidateId as string } },
        body: { body, ...(ratings ? { ratings } : {}) },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      if (candidateId !== null) {
        void qc.invalidateQueries({ queryKey: commentsKey(candidateId) });
      }
    },
  });
}

/** Delete one of the caller's own comments. On success, refresh that candidate's comment list. */
export function useDeleteComment(candidateId: string | null) {
  const qc = useQueryClient();
  return useMutation<void, Error, { commentId: string }>({
    mutationFn: async ({ commentId }) => {
      const res = await apiClient.DELETE('/candidates/{candidateId}/comments/{commentId}', {
        params: { path: { candidateId: candidateId as string, commentId } },
      });
      if (!res.ok) throw new Error(res.error.message);
    },
    onSuccess: () => {
      if (candidateId !== null) {
        void qc.invalidateQueries({ queryKey: commentsKey(candidateId) });
      }
    },
  });
}
