import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { MessageType, type PermissionRuleFile } from '@/shared';

interface RawState {
  status?: string;
  error?: string;
  files?: PermissionRuleFile[];
}

export interface UsePermissionRulesResult {
  /** The settings files that apply and the allow rules in each, or null while the first read is on its way. */
  files: PermissionRuleFile[] | null;
  /** Why the rules could not be asked for at all. A single file that cannot be read says so in its own entry. */
  error: string | null;
  deleting: boolean;
  /** Remove one rule from one of the listed files. Rejects with the backend's reason when it could not. */
  deleteRule: (file: string, rule: string) => Promise<void>;
}

/**
 * The "don't ask again" rules of the CLI's settings files (GET_PERMISSION_RULES / DELETE_PERMISSION_RULE).
 * [workingDir] undefined asks for the user's file alone.
 */
export function usePermissionRules(workingDir: string | undefined): UsePermissionRulesResult {
  const { isConnected, send, subscribe } = useBridgeContext();
  const queryClient = useQueryClient();

  useEffect(() => subscribe(MessageType.CLAUDE_SETTINGS_CHANGED, () => {
    void queryClient.invalidateQueries({ queryKey: [MessageType.GET_PERMISSION_RULES] });
  }), [subscribe, queryClient]);

  const query = useQuery<PermissionRuleFile[], Error>({
    queryKey: [MessageType.GET_PERMISSION_RULES, workingDir ?? null],
    enabled: isConnected,
    // The CLI writes these files while a chat runs, and not every one of them is watched: ask again on each visit.
    refetchOnMount: 'always',
    queryFn: async () => {
      const r = (await send(MessageType.GET_PERMISSION_RULES, { workingDir })) as RawState;
      if (r?.status === 'ok' && r.files) return r.files;
      throw new Error(r?.error ?? 'Failed to read the permission rules');
    },
  });

  const mutation = useMutation<void, Error, { file: string; rule: string }>({
    mutationFn: async ({ file, rule }) => {
      const r = (await send(MessageType.DELETE_PERMISSION_RULE, { workingDir, file, rule })) as RawState;
      if (r?.status !== 'ok') throw new Error(r?.error ?? 'Failed to delete the rule');
    },
    // Read again whatever happened: after a refusal the list is what says whether the rule is still there.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [MessageType.GET_PERMISSION_RULES] }),
  });

  return {
    files: query.data ?? null,
    error: query.error?.message ?? null,
    deleting: mutation.isPending,
    deleteRule: async (file, rule) => { await mutation.mutateAsync({ file, rule }); },
  };
}
