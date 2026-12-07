/**
 * TanStack Query hooks for interview scheduling (contract 1.16.0): the org Calendly settings + the
 * "invite to interview" action. Per CLAUDE.md, server state lives in Query; the api-client returns
 * errors on the result, so each hook throws on `!res.ok` to feed Query's error channel.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Application, InterviewSettings } from '@artpark/shared-types';
import { apiClient } from '../lib/apiClient.js';

const settingsKey = ['settings', 'interview'] as const;

/** The org interview-scheduling settings (Calendly link + default message). */
export function useInterviewSettings() {
  return useQuery<InterviewSettings>({
    queryKey: settingsKey,
    queryFn: async () => {
      const res = await apiClient.GET('/settings/interview');
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/** Save the org interview-scheduling settings. */
export function useUpdateInterviewSettings() {
  const qc = useQueryClient();
  return useMutation<InterviewSettings, Error, InterviewSettings>({
    mutationFn: async (body) => {
      const res = await apiClient.PUT('/settings/interview', { body });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: (data) => {
      qc.setQueryData(settingsKey, data);
    },
  });
}

/** The result of inviting to interview: the updated application + the link to share. */
export interface InviteResult {
  application: Application;
  schedulingUrl: string | null;
}

/**
 * Invite a shortlisted application to interview — moves it to the interviewing stage and returns the
 * org scheduling link. On success we invalidate the role namespace so the board + applications refresh.
 */
export function useInviteToInterview(roleId: string | null) {
  const qc = useQueryClient();
  return useMutation<InviteResult, Error, { applicationId: string }>({
    mutationFn: async ({ applicationId }) => {
      const res = await apiClient.POST('/applications/{applicationId}/interview-invite', {
        params: { path: { applicationId } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data as InviteResult;
    },
    onSuccess: () => {
      if (roleId !== null) {
        void qc.invalidateQueries({ queryKey: ['role', roleId] });
      }
      void qc.invalidateQueries({ queryKey: ['applications'] });
    },
  });
}
