import { useQuery } from '@tanstack/react-query';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { readWorkingDirFromUrl } from '@/contexts/workingDirParam';
import { MessageType } from '@/shared';

/**
 * Whether the IDE can open its embedded browser's DevTools without harm (#690).
 *
 * Only the IDE knows: it depends on the machine it runs on and on how it runs
 * JCEF, neither of which the page can see. `undefined` while the question is out.
 * A question that fails counts as available — the IDE refuses by itself where
 * opening would harm, so a wrong "yes" here cannot suspend anything.
 */
export function useDevToolsAvailable(enabled: boolean): boolean | undefined {
  const { send } = useBridgeContext();

  const query = useQuery({
    queryKey: ['dev-tools-available'],
    enabled,
    queryFn: async () => {
      const reply = await send<{ available?: boolean }>(MessageType.GET_DEV_TOOLS_AVAILABLE, {
        workingDir: readWorkingDirFromUrl(),
      });
      return reply?.available !== false;
    },
  });

  return query.isError ? true : query.data;
}
