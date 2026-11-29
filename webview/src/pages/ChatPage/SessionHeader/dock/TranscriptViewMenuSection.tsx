import { useState } from 'react';
import Tippy from '@tippyjs/react/headless';
import toast from 'react-hot-toast';
import { CheckIcon, ChevronRightIcon } from '@heroicons/react/20/solid';
import { useTranslation } from '@/i18n';
import { Tooltip } from '@/components/Tooltip';
import { useSettings } from '@/contexts/SettingsContext';
import { useSessionContextOrNull } from '@/contexts/SessionContext';
import { useSessionViewOrNull } from '@/contexts/SessionViewContext';
import { SettingKey, TRANSCRIPT_VIEW_MODES, type TranscriptViewMode } from '@/types/settings';
import { useTranscriptViewMode } from '../../message-renderers/transcriptViewMode';
import { useBelowXs } from '@/hooks/useBelowXs';
import { setPendingTranscriptView } from '@/utils/pendingTranscriptView';

const CLASSIC = 'classic';
type Choice = TranscriptViewMode | typeof CLASSIC;

/**
 * Marks the second menu so the ⋮ menu's own outside-click check can tell a press
 * inside it from a press outside. The second menu is drawn into `<body>`, so it
 * is not inside the ⋮ menu's DOM, and without this the press that picks a view
 * would close the ⋮ menu first and the pick would never land.
 */
export const TRANSCRIPT_VIEW_SUBMENU_ATTRIBUTE = 'data-transcript-view-submenu';

/**
 * "Transcript view" in the header menu: a row that opens a second menu beside
 * it when the pointer rests on it, the way the desktop app's menu does. The
 * second menu picks how THIS session's chat is drawn, and the check marks the
 * view in use, which for a session that has not been picked is the default from
 * the settings screen. A pick is the session's own and changes no setting.
 *
 * The second menu is Tippy's, like the other menus in this UI, for what a hand
 * drawn box cannot do: it opens toward the start side of the row, and Popper
 * flips it to the other side when there is no room, and it is drawn into
 * `<body>` so the ⋮ menu cannot clip it. It is `interactive`, so the pointer can
 * travel from the row onto the menu without closing it.
 *
 * Below the `xs` breakpoint there is no room beside the menu, and no pointer to rest on the row: the views unfold
 * under it on a press.
 *
 * In a chat that has not sent anything yet there is no session to attach the
 * pick to: it waits in the page and the first message starts the session in it
 * (see pendingTranscriptView).
 */
export function TranscriptViewMenuSection({ onPick }: { onPick: () => void }) {
  const { t } = useTranslation('chat');
  const { settings, overrides, updateSettingWithScope } = useSettings();
  const setSessionView = useSessionViewOrNull()?.setSessionView;
  const sessionId = useSessionContextOrNull()?.currentSessionId ?? null;
  const current = useTranscriptViewMode() ?? CLASSIC;
  const narrow = useBelowXs();
  const [unfolded, setUnfolded] = useState(false);

  const choices: Choice[] = [...TRANSCRIPT_VIEW_MODES, CLASSIC];
  const pick = (choice: Choice) => {
    // A chat that has not started has no session to keep the pick under: it waits in the page and the first
    // message starts the session in it (see pendingTranscriptView).
    if (!sessionId) {
      setPendingTranscriptView(choice);
      onPick();
      return;
    }
    void setSessionView?.(sessionId, choice);
    onPick();
  };

  const defaultChoice: Choice = settings[SettingKey.TRANSCRIPT_VIEW_MODE] ?? 'normal';
  const makeDefault = () => {
    // A change of the default, kept where the default in effect is: the project's if it sets one, else the user's.
    const scope = overrides?.includes(SettingKey.TRANSCRIPT_VIEW_MODE) ? 'project' : 'global';
    void updateSettingWithScope(SettingKey.TRANSCRIPT_VIEW_MODE, current, scope);
    toast.success(t('sessionHeader.transcriptView.defaultOffer.saved', { mode: t(`sessionHeader.transcriptView.${current}`) }));
    onPick();
  };

  // The rows of the second menu, drawn beside the row or, below `xs`, under it.
  const rows = (
    <>
      {choices.map((choice) => (
        // Classic says what it is: it is not a view of the desktop app's, so its name alone does not.
        <Tooltip key={choice} content={choice === CLASSIC ? t('sessionHeader.transcriptView.classicHint') : undefined} placement="left">
          <button
            type="button"
            role="menuitemradio"
            aria-checked={choice === current}
            onClick={() => pick(choice)}
            className="flex w-full items-center justify-between px-3 py-1.5 text-sm text-text-primary hover:bg-surface-hover"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span>{t(`sessionHeader.transcriptView.${choice}`)}</span>
              {choice === defaultChoice && (
                // Which view a new session opens in, whatever this one is switched to.
                <span className="shrink-0 rounded-full border border-border-default px-1.5 text-[0.625rem] leading-4 text-text-secondary">
                  {t('sessionHeader.transcriptView.defaultBadge')}
                </span>
              )}
            </span>
            {choice === current && <CheckIcon className="ms-2 w-4 h-4 shrink-0 text-text-secondary" />}
          </button>
        </Tooltip>
      ))}
      {current !== defaultChoice && (
        // Only for a view that is not the default yet, as in the desktop app: the way to keep it for every session.
        <>
          <div className="my-1 border-t border-border-default" />
          <button
            type="button"
            role="menuitem"
            onClick={makeDefault}
            className="flex w-full items-center px-3 py-1.5 text-start text-sm text-text-primary hover:bg-surface-hover"
          >
            {t('sessionHeader.transcriptView.setDefault', { mode: t(`sessionHeader.transcriptView.${current}`) })}
          </button>
        </>
      )}
    </>
  );

  const rowClass = 'flex w-full items-center justify-between px-3 py-1.5 text-sm text-text-primary hover:bg-surface-hover cursor-default';

  // Below `xs` the ⋮ menu spans the window and there is no room beside it: a press unfolds the rows under the row.
  if (narrow) {
    return (
      <div className="border-t border-border-default py-1">
        <div
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={unfolded}
          tabIndex={0}
          onClick={() => setUnfolded((v) => !v)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            setUnfolded((v) => !v);
          }}
          className={rowClass}
        >
          <span>{t('sessionHeader.transcriptView.title')}</span>
          <ChevronRightIcon className={`w-4 h-4 text-text-secondary ${unfolded ? 'rotate-90' : 'rtl:rotate-180'}`} />
        </div>
        {unfolded && (
          <div role="group" aria-label={t('sessionHeader.transcriptView.title')} className="ps-3">
            {rows}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="border-t border-border-default py-1">
      <Tippy
        interactive
        // Opens on the pointer resting on the row. A click on it does nothing: the second menu is
        // already open by then, and a toggle would close it under the pointer.
        trigger="mouseenter focus"
        hideOnClick={false}
        placement="left-start"
        offset={[-4, 0]}
        delay={[80, 120]}
        appendTo={() => document.body}
        render={(attrs) => (
          <div
            role="menu"
            aria-label={t('sessionHeader.transcriptView.title')}
            {...{ [TRANSCRIPT_VIEW_SUBMENU_ATTRIBUTE]: '' }}
            className="min-w-[10rem] max-w-[16rem] bg-surface-raised border border-border-default rounded-md shadow-xl py-1 z-50"
            {...attrs}
          >
            {rows}
          </div>
        )}
      >
        <div
          role="menuitem"
          aria-haspopup="menu"
          tabIndex={0}
          className={rowClass}
        >
          <span>{t('sessionHeader.transcriptView.title')}</span>
          <ChevronRightIcon className="w-4 h-4 text-text-secondary rtl:rotate-180" />
        </div>
      </Tippy>
    </div>
  );
}
