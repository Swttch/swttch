import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { DevToolsBlockedDialog } from './DevToolsBlockedDialog';
import { SettingRow } from '../../common';
import { getAdapter } from '@/adapters';
import { useSettings } from '@/contexts/SettingsContext';
import { useDevToolsAvailable } from '@/hooks/useDevToolsAvailable';
import { useTranslation } from '@/i18n';
import { Route, routeToPath } from '@/router/routes';
import { ClientEnv } from '@/shared';

const BUTTON_CLASS =
  'rounded-lg border border-border-default bg-surface-overlay px-3 py-1.5 text-sm text-text-primary transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-surface-overlay';

/**
 * Opens the embedded browser's DevTools.
 *
 * An action, not a setting: there is nothing to persist, so it is a button
 * rather than a toggle. F12 used to open DevTools, which meant the chat swallowed
 * the IDE's own F12 shortcuts, Alt+F12 (the Terminal tool window in WebStorm)
 * included, with no way to turn it off, so the entry point moved here (#333).
 * A Mac now also has Cmd+Option+I, the key its browsers use for the same thing: no
 * IDE keymap binds it, so it takes nothing from the IDE (see devToolsShortcut).
 * Elsewhere this button is still the only way in.
 *
 * Where the IDE says opening them would suspend its embedded browsers (#690), the
 * button explains that instead of opening them (see DevToolsBlockedDialog).
 */
export function DevToolsRow() {
  const { t } = useTranslation('settings');
  const { ideAttached } = useSettings();
  // A browser tab has DevTools of its own, whether or not an IDE hosts the backend.
  const inIde = ideAttached && getAdapter().type !== ClientEnv.BROWSER;
  const available = useDevToolsAvailable(inIde);
  const location = useLocation();
  const [explaining, setExplaining] = useState(false);

  return (
    <>
      <SettingRow
        label={t('ide.devTools.label')}
        description={inIde ? t('ide.devTools.description') : t('ide.devTools.unavailable')}
      >
        <button
          type="button"
          aria-label={t('ide.devTools.label')}
          disabled={!inIde || available === undefined}
          onClick={() => {
            if (available === false) {
              setExplaining(true);
              return;
            }
            void getAdapter().openDevTools();
          }}
          className={BUTTON_CLASS}
        >
          {t('ide.devTools.action')}
        </button>
      </SettingRow>
      {explaining && (
        <DevToolsBlockedDialog
          // Opened over a conversation, the browser gets that conversation, not the settings window.
          target={
            location.state?.backgroundLocation ?? {
              pathname: routeToPath(Route.NEW_SESSION),
              search: location.search,
            }
          }
          onClose={() => setExplaining(false)}
        />
      )}
    </>
  );
}
