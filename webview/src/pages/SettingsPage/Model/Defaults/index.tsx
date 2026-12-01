import { SettingSection } from '../../common';
import { DefaultModelRow } from './DefaultModelRow';
import { SyncToDefaultRow } from './SyncToDefaultRow';
import { RotateModelShortcutRow } from './RotateModelShortcutRow';

/**
 * Which model a new session starts on, whether changing one session's model
 * moves that default, and which key switches to the next model.
 *
 * Untitled, because the page's own heading already says Model.
 */
export function DefaultsSection() {
  return (
    <SettingSection>
      <DefaultModelRow />
      <SyncToDefaultRow />
      <RotateModelShortcutRow />
    </SettingSection>
  );
}
