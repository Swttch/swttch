/**
 * What switches the chat to the next model, decided in one place.
 *
 * The keystroke handler, the Help window's shortcut list and the model tag's
 * tooltip all depend on this module, so the key that works, the key that is
 * listed and the key that is promised cannot disagree (issue #796).
 */

import {
  RotateModelShortcut,
  resolveRotateModelShortcut,
  type RotateModelShortcutSettings,
} from '@/shared';
import { matchesShortcut, type ShortcutEvent } from './shortcut';

/** The built-in keys, in the combo spelling the Help window reads. */
export const ROTATE_MODEL_DEFAULT_COMBO = 'Mod+Shift+.';

/**
 * The combination the user recorded, in stored form, or null when the mode is
 * not custom or nothing has been recorded yet.
 *
 * A custom mode with nothing recorded binds nothing rather than falling back to
 * the built-in keys: a silent fallback would leave the row showing "Custom"
 * while some other key did the work.
 */
export function rotateModelCustomCombo(settings: RotateModelShortcutSettings): string | null {
  if (resolveRotateModelShortcut(settings) !== RotateModelShortcut.Custom) return null;
  return settings.rotateModelShortcutCustom || null;
}

/** The combinations that switch the model, in the combo spelling the Help window reads. Empty when off. */
export function rotateModelCombos(settings: RotateModelShortcutSettings): string[] {
  const mode = resolveRotateModelShortcut(settings);
  if (mode === RotateModelShortcut.Off) return [];
  if (mode === RotateModelShortcut.Custom) {
    const custom = rotateModelCustomCombo(settings);
    return custom ? [custom] : [];
  }
  return [ROTATE_MODEL_DEFAULT_COMBO];
}

/**
 * Does this keydown switch to the next model under these settings?
 *
 * The built-in keys keep their original reading: either Cmd or Ctrl, on any
 * platform, with the typed character '.' or '>' (Shift+. types '>' on a US
 * layout). Only a recorded combination goes through the stored-shortcut matcher.
 */
export function isRotateModelShortcut(
  event: ShortcutEvent,
  settings: RotateModelShortcutSettings,
): boolean {
  const mode = resolveRotateModelShortcut(settings);
  if (mode === RotateModelShortcut.Off) return false;
  if (mode === RotateModelShortcut.Custom) {
    return matchesShortcut(event, rotateModelCustomCombo(settings));
  }
  return (event.metaKey || event.ctrlKey) && event.shiftKey && (event.key === '.' || event.key === '>');
}
