import { useEffort } from '@/hooks/useEffort';

/**
 * The effort level written beside the model's name (#771). It is the level the model panel shows, `Auto` included,
 * and nothing for a model without effort levels. Ultracode is named alone here: its full label is longer than the
 * model's name beside it.
 */
export function EffortSuffix() {
  const { supportsEffort, def, ultracodeEnabled } = useEffort();
  if (!supportsEffort) return null;
  return <span className="ng-effort shrink-0">{ultracodeEnabled ? 'Ultracode' : def.label}</span>;
}
