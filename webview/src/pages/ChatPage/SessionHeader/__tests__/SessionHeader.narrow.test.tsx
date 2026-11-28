import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { DockItemId } from '@/types/settings';
import { SessionHeader } from '..';

/**
 * #771: below `xs` the top bar is a small status bar over the row of the session's title, and the new tab button goes
 * with the title when the person keeps it in the dock.
 */

let narrow = false;
let visible: DockItemId[] = [];

vi.mock('@/hooks/useBelowXs', () => ({ useBelowXs: () => narrow }));
vi.mock('../dock/useDockLayout', () => ({ useDockLayout: () => ({ layout: { visible, order: visible } }) }));
vi.mock('../dock/Dock', () => ({
  Dock: ({ without }: { without?: string }) => <>{visible.filter((id) => id !== without).map((id) => <button key={id}>{id}</button>)}</>,
}));
vi.mock('../dock/OverflowMenu', () => ({ OverflowMenu: () => <button>overflow</button> }));
vi.mock('../AccountSwitcher', () => ({ AccountSwitcher: () => <button>account</button> }));
vi.mock('../SessionDropdown', () => ({ SessionDropdown: () => <button>title</button> }));
vi.mock('../WorkingDirDropdown', () => ({ WorkingDirDropdown: () => <button>folder</button> }));
vi.mock('../NewTabButton', () => ({ NewTabButton: () => <button>new tab by title</button> }));

const statusBar = () => within(screen.getByTestId('status-bar'));

describe('SessionHeader below xs (#771)', () => {
  beforeEach(() => {
    narrow = true;
    visible = [DockItemId.TOKEN_BATTERY, DockItemId.NEW_TAB, DockItemId.SETTINGS];
  });

  it('puts the dock, the menu and the account in the status bar, and the new tab button by the title', () => {
    render(<SessionHeader />);

    expect(statusBar().getAllByRole('button').map((b) => b.textContent)).toEqual([
      DockItemId.TOKEN_BATTERY, DockItemId.SETTINGS, 'overflow', 'account',
    ]);
    const titleRow = screen.getByRole('button', { name: 'title' }).parentElement!;
    expect(within(titleRow).getByRole('button', { name: 'new tab by title' })).toBeTruthy();
  });

  it('shows no new tab button by the title when it was put away from the dock', () => {
    visible = [DockItemId.SETTINGS];

    render(<SessionHeader />);

    expect(screen.queryByRole('button', { name: 'new tab by title' })).toBeNull();
  });

  it('leaves the dock as it was in a wider window', () => {
    narrow = false;

    render(<SessionHeader />);

    expect(screen.queryByRole('button', { name: 'new tab by title' })).toBeNull();
    expect(statusBar().getByRole('button', { name: DockItemId.NEW_TAB })).toBeTruthy();
  });
});
