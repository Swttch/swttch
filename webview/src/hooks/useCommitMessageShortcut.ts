import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { useWorkingDirOrNull } from '@/contexts/WorkingDirContext';
import { MessageType, type CommitMessageShortcut } from '@/shared';

interface ShortcutReply {
  shortcut?: CommitMessageShortcut;
  error?: string;
}

const QUERY_KEY = 'commit-message-shortcut';

function shortcutOf(reply: ShortcutReply | undefined): CommitMessageShortcut {
  if (!reply?.shortcut) throw new Error(reply?.error ?? 'No answer');
  return reply.shortcut;
}

/**
 * The IDE keymap's shortcut for "Generate Commit Message" (#763).
 *
 * The keymap is the only place it is kept, so this reads it from the IDE rather than
 * from our settings, and asks again when the window comes back into focus: the user
 * may have changed it in the IDE's own Keymap settings meanwhile.
 */
export function useCommitMessageShortcut(enabled: boolean) {
  const { send } = useBridgeContext();
  const workingDir = useWorkingDirOrNull()?.workingDirectory ?? undefined;
  const queryClient = useQueryClient();
  const queryKey = [QUERY_KEY, workingDir];

  const query = useQuery({
    queryKey,
    enabled,
    refetchOnWindowFocus: true,
    queryFn: async () =>
      shortcutOf(await send<ShortcutReply>(MessageType.GET_COMMIT_MESSAGE_SHORTCUT, { workingDir })),
  });

  const save = useMutation({
    mutationFn: async (shortcut: string | null) =>
      shortcutOf(await send<ShortcutReply>(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, { shortcut, workingDir })),
    onSuccess: (shortcut) => queryClient.setQueryData(queryKey, shortcut),
  });

  const failure = save.error ?? query.error;

  return {
    shortcut: query.data,
    setShortcut: (shortcut: string | null) => save.mutate(shortcut),
    isSaving: save.isPending,
    errorMessage: failure instanceof Error ? failure.message : null,
  };
}
