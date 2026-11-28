import { useBelowXs } from '@/hooks/useBelowXs';
import { SESSION_BAR_HEIGHT, STATUS_BAR_HEIGHT } from '@/contexts/TopBarContext';
import { DockItemId } from '@/types/settings';
import { NewTabButton } from './NewTabButton';
import { useDockLayout } from './dock/useDockLayout';
import { SessionDropdown } from './SessionDropdown';
import { WorkingDirDropdown } from './WorkingDirDropdown';
import { Dock } from './dock/Dock';
import { OverflowMenu } from './dock/OverflowMenu';
import { AccountSwitcher } from './AccountSwitcher';
import './sessionHeader.css';

/**
 * The top bar. Only draws: what the page tells the world around it (tab title
 * and icon, alerts, activity reports) is done by `ChatPage`, so the bar can be
 * left out of the page without the page going quiet.
 *
 * Below `xs` it is two rows, because the icons would leave the session's title no room: a small status bar on top with
 * the dock, the ⋮ menu and the account, and under it the folder, the title and the new tab button.
 */
export function SessionHeader() {
  const narrow = useBelowXs();
  const { layout } = useDockLayout();
  // The new tab button goes with the title there. Only if it is kept in the dock: what the person put away stays away.
  const newTabByTitle = narrow && layout.visible.includes(DockItemId.NEW_TAB);

  return (
    <div className="flex h-full justify-between items-center px-2 py-1 max-xs:flex-col max-xs:items-stretch max-xs:py-0">
      {/* Left (below `xs`, the second row): Working directory dropdown + Session dropdown */}
      <div className="min-w-0 flex-1 flex items-center max-xs:flex-none" style={narrow ? { height: SESSION_BAR_HEIGHT } : undefined}>
        <WorkingDirDropdown />
        <SessionDropdown />
        {newTabByTitle && (
          <div className="ms-auto flex-shrink-0">
            <NewTabButton />
          </div>
        )}
      </div>

      {/* Right: the icons the user chose to keep out, then the ⋮ menu holding
          every feature. Empty by default, so a fresh install shows only ⋮ —
          which is the point: this side used to accumulate an icon per feature
          and squeeze the session title on the left. The account switcher stays
          OUTSIDE the dock system: it is a picker (a list of saved accounts), not
          a single action, so it always sits as its own icon at the far right.

          Notifications land here too, once they exist: a bell BETWEEN <Dock />
          and <OverflowMenu />, always shown and not a DockItemId — alerts you
          never asked to see must not be hideable, so the dock (whose whole job
          is letting you hide things) is the wrong home for it. */}
      <div
        className="status-bar flex items-center gap-1 flex-shrink-0 max-xs:order-first max-xs:justify-end max-xs:gap-0.5"
        style={narrow ? { height: STATUS_BAR_HEIGHT } : undefined}
        data-testid="status-bar"
      >
        <Dock without={newTabByTitle ? DockItemId.NEW_TAB : undefined} />
        <OverflowMenu />
        <AccountSwitcher />
      </div>
    </div>
  );
}
