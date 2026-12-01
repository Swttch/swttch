import { useEffect, type ReactNode } from 'react';
import { Tag } from '@/pages/ChatPage/ChatInput/Tag';
import { useChatStreamContext } from '@/contexts/ChatStreamContext';
import { SWITCH_MODEL_EVENT } from '@/pages/ChatPage/ModelSwitchOverlay';
import { modelChangeLabel } from '@/pages/ChatPage/modelChangeLabel';
import { DEFAULT_MODEL_ALIAS, resolveModelInfo, resolveModelLabel, toDisplayLabel, toModelAlias } from '@/types/models';
import { useCurrentModel } from '@/hooks/useCurrentModel';
import { useModelSwitch } from '@/hooks/useModelSwitch';
import { useModelCatalog } from '@/hooks/useModelCatalog';
import { LoadedMessageType } from '@/types';
import { ModelInfo } from '@/types/slashCommand';
import { useTranslation } from '@/i18n';
import { useSettingsOrNull } from '@/contexts/SettingsContext';
import type { RotateModelShortcutSettings } from '@/shared';
import { rotateModelCombos } from '@/utils/rotateModelShortcut';
import { displayShortcut } from '@/utils/shortcut';
import { isMac } from '@/config/environment';

/** Fired by the ⌘/Ctrl+Shift+. shortcut to rotate to the next model. */
export const ROTATE_MODEL_EVENT = 'rotate-model';

/**
 * Last-resort label for a list that has no default row to fall back to. Humanize the coarse alias ("opus" → "Opus") so
 * the indicator stays meaningful instead of vanishing; fall back to the raw value if even the family is unknown.
 */
function fallbackModelLabel(current: string): string {
  const alias = toModelAlias(current);
  if (alias === DEFAULT_MODEL_ALIAS) return current;
  return alias.charAt(0).toUpperCase() + alias.slice(1);
}

/**
 * What the chip names.
 *
 * The chip answers "which model is running right now", which makes the
 * `default` row the one place where the row's own name is the wrong answer: it
 * names a choice ("follow whatever the default is"), not a model. The chip
 * spells out the model behind it instead. A default row the CLI did not resolve
 * (an older CLI omits the field) has no model to spell, so it keeps its name.
 *
 * Then the dated snapshot goes: "Haiku 4.5 (20251001)" eats the composer's
 * bottom row, and the date is the part least worth that space. A context suffix
 * like "(1M)" stays, because it changes which model you get. The tag's tooltip
 * still carries the name whole.
 */
export function chipLabel(info: ModelInfo): string {
  const full = info.isDefaultRow && info.resolvedModel
    ? toDisplayLabel(info.resolvedModel)
    : resolveModelLabel(info);
  return full.replace(/\s*\(\d{4,}\)/g, '');
}

/**
 * Always-on indicator of the current session model in the composer's
 * bottom bar. Clicking (or ⌘/Ctrl+Shift+M) opens the existing
 * `ModelSwitchOverlay`; ⌘/Ctrl+Shift+. rotates to the next model.
 *
 * The label is the real model name resolved from the CLI model info
 * (see `chipLabel`). If the current model can't be resolved
 * (models not loaded yet), the tag renders nothing.
 *
 * `suffix` is drawn after the name, inside the same button.
 */
export function ModelTag({ suffix }: { suffix?: ReactNode } = {}) {
  const { t } = useTranslation('chat');
  const { appendMessage } = useChatStreamContext();
  const switchModel = useModelSwitch();
  const currentModel = useCurrentModel();
  // Memoized, so the array keeps a stable reference across renders (the rotate effect below depends on `models`).
  const models: ModelInfo[] = useModelCatalog();
  const appSettings = useSettingsOrNull()?.settings;

  useEffect(() => {
    const handleRotate = () => {
      if (models.length === 0) return;
      const info = resolveModelInfo(models, currentModel);
      const idx = info ? models.indexOf(info) : -1;
      const next = models[(idx + 1) % models.length];

      // Instant local feedback. The CLI's `/model` echo only appears once a
      // message is sent (and not at all if the process has exited), so this is
      // what makes the change visible immediately. The echo is deduped against
      // this notification in UserMessageRenderer, so they never double up; on
      // reload this (ephemeral) notification is gone and the echo takes over.
      appendMessage({
        type: LoadedMessageType.Notification,
        uuid: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        summary: t('chatInput.modelTag.setModelNotification', { model: modelChangeLabel(next) }),
        modelChangeValue: next.value,
      });
      void switchModel(next.value);
    };

    window.addEventListener(ROTATE_MODEL_EVENT, handleRotate);
    return () => window.removeEventListener(ROTATE_MODEL_EVENT, handleRotate);
  }, [models, currentModel, appendMessage, t, switchModel]);

  // Models not loaded yet — nothing meaningful to show. The CLI config arrives
  // shortly and fills this in; this is the ONLY case where the tag is hidden.
  if (models.length === 0) return null;

  // The slot shows the row the current model is, or the default row when the list has no such row, and a send runs
  // exactly the model shown here (#789). So there is no raw name to show: a name the list does not know would be a
  // model that is not the one that runs.
  const info = resolveModelInfo(models, currentModel);
  // The tooltip has room for the whole story, so it says what the model-change
  // line says: on the `default` row, both the choice and the model behind it.
  // That is also what keeps the default row distinguishable from a row the user
  // picked by name, which the chip alone can no longer show.
  const label = info ? modelChangeLabel(info) : fallbackModelLabel(currentModel);
  const chip = info ? chipLabel(info) : label;

  const handleClick = () => {
    window.dispatchEvent(new CustomEvent(SWITCH_MODEL_EVENT));
  };

  // The tooltip names the key that works. The built-in keys keep their short spelling; a recorded combination is drawn
  // as the settings screen draws it; with the key turned off the tooltip promises none.
  const rotateSettings = (appSettings ?? {}) as RotateModelShortcutSettings;
  const rotateCombo = rotateModelCombos(rotateSettings)[0];
  const rotateHint = !rotateCombo
    ? null
    : rotateSettings.rotateModelShortcut === 'custom'
      ? displayShortcut(rotateCombo)
      : isMac() ? '⌘⇧.' : 'Ctrl+Shift+.';
  const switchTitle = rotateHint
    ? t('chatInput.modelTag.switchModel', { hint: rotateHint })
    : t('chatInput.modelTag.switchModelNoHint');

  return (
    <Tag
      // The label may be ellipsized, so carry the full model name in the
      // tooltip — that is where a truncated custom name stays readable.
      title={`${label} — ${switchTitle}`}
      // Pressing the tag must not take focus from where it was: the panel it opens hands
      // focus back to that element when it closes, and it should not be this button.
      onMouseDown={(e) => e.preventDefault()}
      onClick={handleClick}
    >
      {/* Custom catalogs carry long model names, so cap the width and ellipsize
          rather than letting the bottom row grow or wrap (issue #217). The full
          name stays available in the tag's tooltip. */}
      <span className="composer-tag-full hidden xs:inline truncate max-w-[12rem]">{chip}</span>
      <span className="composer-tag-short inline xs:hidden truncate max-w-[6rem]">{chip.split(' ')[0]}</span>
      {suffix}
    </Tag>
  );
}
