import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FollowUpBehavior } from '@/shared';
import { SettingKey } from '@/types/settings';
import { AttachMenu } from '../AttachMenu';

/**
 * #771: the next-gen composer keeps the follow-up behavior (queue or steer) in the + menu, under the slash commands,
 * with the two choices in a menu of their own that opens beside it. Where the window has no room beside the menu, the
 * choices unfold inside it, under the item, on a press.
 */

vi.mock('@/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts/BridgeContext', () => ({ useBridgeContext: () => ({ send: vi.fn() }) }));
vi.mock('@/hooks/useOpenSessionInDesktop', () => ({
  useOpenSessionInDesktop: () => ({ canOpen: false, open: vi.fn(), dialog: null }),
}));

const settingsMock = {
  settings: { composerFollowUpBehavior: null } as Record<string, unknown>,
  overrides: [] as string[],
  updateSettingWithScope: vi.fn().mockResolvedValue(undefined),
};
vi.mock('@/contexts/SettingsContext', () => ({ useSettings: () => settingsMock }));

const FOLLOW_UP = 'chatInput.followUpMenu.label';
const QUEUE = 'chatInput.followUpMenu.queue';
const STEER = 'chatInput.followUpMenu.steer';

async function openMenu(followUp: boolean) {
  const user = userEvent.setup();
  render(
    <AttachMenu followUp={followUp} addFileAttachment={vi.fn()} addFolderAttachment={vi.fn()} attachPickedFiles={vi.fn()} onSlashCommand={vi.fn()} />,
  );
  await user.hover(screen.getByRole('button'));
  await screen.findByRole('button', { name: 'chatInput.attachMenu.slashCommands' });
  return user;
}

/** jsdom lays nothing out: the item ends 250px in, the choices are 220px wide, and the window is `window` wide. */
function lay(window: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const right = this === document.documentElement ? window : 250;
    const width = this.hasAttribute('data-follow-up-measure') ? 220 : right;
    return { x: 0, y: 0, top: 0, left: 0, bottom: 0, height: 0, right, width, toJSON: () => ({}) } as DOMRect;
  });
}

beforeEach(() => {
  settingsMock.settings = { composerFollowUpBehavior: null };
  settingsMock.overrides = [];
  settingsMock.updateSettingWithScope.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AttachMenu follow-up item (#771)', () => {
  beforeEach(() => lay(1000));

  it('stands right under the slash commands', async () => {
    await openMenu(true);

    const names = screen.getAllByRole('button').map((button) => button.textContent);
    expect(names.indexOf(FOLLOW_UP)).toBe(names.indexOf('chatInput.attachMenu.slashCommands') + 1);
    expect(names.indexOf(FOLLOW_UP)).toBe(names.indexOf('chatInput.attachMenu.openInDesktop') - 1);
  });

  it('opens the two choices on hover, with the behavior in effect ticked', async () => {
    const user = await openMenu(true);
    expect(screen.queryByRole('menuitemradio')).toBeNull();

    await user.hover(screen.getByRole('button', { name: FOLLOW_UP }));

    const steer = await screen.findByRole('menuitemradio', { name: STEER });
    expect(steer.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: QUEUE }).getAttribute('aria-checked')).toBe('false');
  });

  it('writes the setting and closes the menus when one is chosen', async () => {
    const user = await openMenu(true);
    await user.hover(screen.getByRole('button', { name: FOLLOW_UP }));

    await user.click(await screen.findByRole('menuitemradio', { name: QUEUE }));

    expect(settingsMock.updateSettingWithScope).toHaveBeenCalledWith(
      SettingKey.COMPOSER_FOLLOW_UP_BEHAVIOR, FollowUpBehavior.Queue, 'global',
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: FOLLOW_UP })).toBeNull());
  });

  it('opens the choices on a press too, for a screen with no hover', async () => {
    const user = await openMenu(true);

    await user.pointer({ keys: '[TouchA]', target: screen.getByRole('button', { name: FOLLOW_UP }) });

    expect(await screen.findByRole('menuitemradio', { name: QUEUE })).toBeTruthy();
  });

  it('is not in the menu of the classic composer', async () => {
    await openMenu(false);

    expect(screen.queryByRole('button', { name: FOLLOW_UP })).toBeNull();
  });
});

describe('AttachMenu follow-up item in a narrow window (#771)', () => {
  beforeEach(() => lay(375));

  const item = () => screen.getByRole('button', { name: FOLLOW_UP });
  const choices = () => screen.queryAllByRole('menuitemradio');

  it('unfolds the choices inside the + menu on a press, and folds them on the next', async () => {
    const user = await openMenu(true);

    await user.click(item());

    expect(choices()).toHaveLength(2);
    expect(item().getAttribute('aria-expanded')).toBe('true');
    // One menu holds both the add items and the choices: nothing floats over it.
    const menu = screen.getByRole('button', { name: 'chatInput.attachMenu.slashCommands' }).closest('[role="menu"]')!;
    expect(choices().every((choice) => menu.contains(choice))).toBe(true);
    expect(document.querySelectorAll('[data-tippy-root]')).toHaveLength(1);

    await user.click(item());

    expect(choices()).toHaveLength(0);
    expect(item().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens nothing on hover, which would move the item from under the pointer', async () => {
    const user = await openMenu(true);

    await user.hover(item());
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(choices()).toHaveLength(0);
  });

  it('writes the setting and closes the menu when one is chosen', async () => {
    const user = await openMenu(true);
    await user.click(item());

    await user.click(screen.getByRole('menuitemradio', { name: QUEUE }));

    expect(settingsMock.updateSettingWithScope).toHaveBeenCalledWith(
      SettingKey.COMPOSER_FOLLOW_UP_BEHAVIOR, FollowUpBehavior.Queue, 'global',
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: FOLLOW_UP })).toBeNull());
  });
});
