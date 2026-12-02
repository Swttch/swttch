import { useCallback } from 'react';
import { getBridge } from '@/api/bridge/Bridge';
import { useWorkingDir } from '@/contexts/WorkingDirContext';
import { MessageType, type ProjectAccountInfo } from '@/shared';
import { useAccountQuery } from './useAccountQuery';

export interface UseProjectAccountResult {
  /** The account the open project runs with when it has one of its own, else null (it follows the global login). */
  projectAccount: ProjectAccountInfo | null;
  /** The open project, or null where none is open (the project selector). */
  workingDirectory: string | null;
  /** Take the project's own account away, and refresh what the screen knows about the account. */
  disconnect: () => Promise<void>;
}

/**
 * The open project's own Claude account (#766): what it is, and the way to remove it. Giving the
 * project one is the dialog's job, because that is a flow with a browser in it.
 */
export function useProjectAccount(): UseProjectAccountResult {
  const { data, refetch } = useAccountQuery();
  const { workingDirectory } = useWorkingDir();

  const disconnect = useCallback(async () => {
    if (!workingDirectory) return;
    await getBridge().request(MessageType.DELETE_PROJECT_ACCOUNT, { workingDir: workingDirectory });
    await refetch();
  }, [workingDirectory, refetch]);

  return { projectAccount: data?.projectAccount ?? null, workingDirectory, disconnect };
}
