import { useEffect, type RefObject } from 'react';
import { SelectionCopier } from '@/api/clipboard/SelectionCopier';
import { useSettingsOrNull } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';

/**
 * Applies the "Copy highlighted text" setting to the text inside one element (#822). While the setting is off, as it
 * is by default, nothing is watched.
 */
export function useCopyOnSelect(areaRef: RefObject<HTMLElement | null>): void {
  const settings = useSettingsOrNull()?.settings;
  const enabled = settings?.[SettingKey.COPY_ON_SELECT] === true;

  useEffect(() => {
    if (!enabled) return;
    return new SelectionCopier(document, () => areaRef.current).attach();
  }, [enabled, areaRef]);
}
