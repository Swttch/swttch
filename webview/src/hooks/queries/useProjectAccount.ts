import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { useWorkingDir } from '@/contexts/WorkingDirContext';
import { MessageType, type ProjectAccounts } from '@/shared';

interface ProjectAccountsResponse {
  status?: string;
  projectAccounts?: ProjectAccounts;
  error?: string;
}

const EMPTY: ProjectAccounts = { entries: [], others: [], selected: null, apiKeys: [], globalApiKey: null, legacy: false };

/** The open project's own accounts (#766): what it lists, which one it runs on, and changing that. */
export function useProjectAccount() {
  const { isConnected, send, subscribe } = useBridgeContext();
  const { workingDirectory } = useWorkingDir();
  const queryClient = useQueryClient();

  const query = useQuery<ProjectAccounts, Error>({
    queryKey: [MessageType.GET_PROJECT_ACCOUNTS, workingDirectory],
    // With no project open it still answers with the registered keys and the global choice.
    enabled: isConnected,
    queryFn: async () => {
      const result = (await send(MessageType.GET_PROJECT_ACCOUNTS, {
        workingDir: workingDirectory ?? undefined,
      })) as ProjectAccountsResponse;
      if (result?.status === 'ok' && result.projectAccounts) return result.projectAccounts;
      throw new Error(result?.error ?? 'Failed to load the project accounts');
    },
  });

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: [MessageType.GET_PROJECT_ACCOUNTS] });
    void queryClient.invalidateQueries({ queryKey: [MessageType.GET_USAGE] });
  }, [queryClient]);

  useEffect(() => subscribe(MessageType.ACCOUNTS_CHANGED, refresh), [subscribe, refresh]);

  const run = useCallback(
    async (type: MessageType, payload: Record<string, unknown>) => {
      const result = (await send(type, { workingDir: workingDirectory, ...payload })) as ProjectAccountsResponse;
      if (result?.status !== 'ok') throw new Error(result?.error ?? 'Failed');
      refresh();
    },
    [send, workingDirectory, refresh],
  );

  const select = useCallback((name: string) => run(MessageType.SELECT_PROJECT_ACCOUNT, { name }), [run]);
  const remove = useCallback((name: string) => run(MessageType.REMOVE_PROJECT_ACCOUNT, { name }), [run]);
  const saveApiKey = useCallback(
    (name: string, key: string) => run(MessageType.SAVE_API_KEY, { name, key }),
    [run],
  );

  return { accounts: query.data ?? EMPTY, workingDirectory, select, remove, saveApiKey };
}
