/**
 * TanStack Query hooks for marketing/syndication (contract 1.17.0): the per-role marketing state, the
 * AI copy generator, and the save/mark-posted mutation. Per CLAUDE.md, server state lives in Query; the
 * api-client returns errors on the result, so each hook throws on `!res.ok` to feed Query's error channel.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MarketingChannel,
  MarketingCopy,
  MarketingPost,
  RoleMarketing,
} from '@artpark/shared-types';
import { apiClient } from '../lib/apiClient.js';

const marketingKey = (roleId: string) => ['role', roleId, 'marketing'] as const;

/** The marketing state (public link + per-channel posts) for a live role. */
export function useRoleMarketing(roleId: string | null) {
  return useQuery<RoleMarketing>({
    queryKey: marketingKey(roleId ?? ''),
    enabled: roleId !== null,
    queryFn: async () => {
      const res = await apiClient.GET('/roles/{roleId}/marketing', {
        params: { path: { roleId: roleId as string } },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/** Generate AI (or template) post copy for one channel. Not persisted — the screen saves on mark-posted. */
export function useGenerateMarketingCopy(roleId: string | null) {
  return useMutation<MarketingCopy, Error, { channel: MarketingChannel }>({
    mutationFn: async ({ channel }) => {
      const res = await apiClient.POST('/roles/{roleId}/marketing/generate', {
        params: { path: { roleId: roleId as string } },
        body: { channel },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
  });
}

/** Save a channel's copy + posted flag. On success, refresh the role's marketing state. */
export function useSaveMarketingPost(roleId: string | null) {
  const qc = useQueryClient();
  return useMutation<
    MarketingPost,
    Error,
    { channel: MarketingChannel; copy: string; posted: boolean }
  >({
    mutationFn: async ({ channel, copy, posted }) => {
      const res = await apiClient.PUT('/roles/{roleId}/marketing/{channel}', {
        params: { path: { roleId: roleId as string, channel } },
        body: { copy, posted },
      });
      if (!res.ok) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      if (roleId !== null) {
        void qc.invalidateQueries({ queryKey: marketingKey(roleId) });
      }
    },
  });
}
