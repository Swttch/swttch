import { useMemo } from 'react';
import { useCliConfig } from '@/contexts/CliConfigContext';
import { useFableProbe } from '@/contexts/FableProbeContext';
import { useVersionInfo } from '@/hooks/useVersionInfo';
import { withFableFallback } from '@/types/models';
import type { ModelInfo } from '@/types/slashCommand';

/**
 * The rows of the model list as the user sees them: the CLI's own list, plus Fable where this account can select it
 * and the list omits it.
 *
 * The model slot, the picker and every send read the rows from here, so a send can only ask for a model that the slot
 * showed (#789). A list that is built in two places is two lists.
 */
export function useModelCatalog(): ModelInfo[] {
  const { controlResponse } = useCliConfig();
  const { cliVersion } = useVersionInfo();
  const { probedAvailable, probedCanonicalModel } = useFableProbe();
  const rows = controlResponse?.response?.response?.models;
  return useMemo(
    () => withFableFallback(rows ?? [], cliVersion, probedAvailable, probedCanonicalModel),
    [rows, cliVersion, probedAvailable, probedCanonicalModel],
  );
}
