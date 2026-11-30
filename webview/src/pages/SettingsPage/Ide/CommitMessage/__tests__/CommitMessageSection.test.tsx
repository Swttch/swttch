import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { resources } from '@/i18n/config';

const updateSettingMock = vi.fn();
let context: Record<string, unknown> = {};

vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => context,
  useSettingsOrNull: () => context,
}));

vi.mock('@/contexts/ClaudeSettingsContext', () => ({
  useClaudeSettings: () => ({}),
  useClaudeSettingsOrNull: () => null,
}));

vi.mock('@/hooks/useCommitMessageShortcut', () => ({
  useCommitMessageShortcut: () => ({ shortcut: undefined, setShortcut: vi.fn(), isSaving: false, errorMessage: null }),
}));

import { CommitMessageSection } from '..';

/** The settings context as the section reads it; the browser runtime of the test stands for Chrome. */
function given(over: {
  ideAttached?: boolean;
  scope?: 'global' | 'project';
  scopeSettings?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  overrides?: string[];
  isLoading?: boolean;
}) {
  context = {
    ideAttached: true,
    isLoading: false,
    scope: 'global',
    scopeSettings: {},
    settings: {},
    overrides: [],
    updateSetting: updateSettingMock,
    resetToGlobal: vi.fn(),
    ...over,
  };
}

const field = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const toggle = () => screen.getByRole('switch') as HTMLButtonElement;

/** The section as the settings screen shows it, at the given address. */
const section = (address = '/settings/ide') => (
  <MemoryRouter initialEntries={[address]}>
    <CommitMessageSection />
  </MemoryRouter>
);

const scrollIntoViewMock = vi.fn();

beforeEach(() => {
  Element.prototype.scrollIntoView = scrollIntoViewMock;
  scrollIntoViewMock.mockReset();
  updateSettingMock.mockReset();
  given({});
});

describe('Commit message settings section (#763)', () => {
  it('lists CLAUDE.md first, then the instructions, then the shortcut', () => {
    render(section());

    const inOrder = [toggle(), field(), screen.getByRole('button', { name: 'Shortcut' })];
    expect(toggle().compareDocumentPosition(inOrder[1])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(field().compareDocumentPosition(inOrder[2])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('takes input in a browser whose backend has an IDE attached', () => {
    given({ ideAttached: true });
    render(section());

    expect(field()).toBeEnabled();
    expect(toggle()).toBeEnabled();
  });

  it('takes no input without an IDE, and says why', () => {
    given({ ideAttached: false });
    render(section());

    expect(field()).toBeDisabled();
    expect(toggle()).toBeDisabled();
    expect(screen.getByText(/available when an ide is connected/i)).toBeInTheDocument();
  });

  it('saves the instructions trimmed when the field loses focus', () => {
    render(section());

    fireEvent.change(field(), { target: { value: '  Start with the ticket.\nNo body.  ' } });
    fireEvent.blur(field());

    expect(updateSettingMock).toHaveBeenCalledWith('commitMessageInstructions', 'Start with the ticket.\nNo body.');
  });

  it('saves what was typed when the row goes away without a blur', () => {
    const view = render(section());

    fireEvent.change(field(), { target: { value: 'Start with the ticket.' } });
    view.unmount();

    expect(updateSettingMock).toHaveBeenCalledWith('commitMessageInstructions', 'Start with the ticket.');
  });

  it('writes nothing when nothing changed', () => {
    given({ scopeSettings: { commitMessageInstructions: 'No body.' } });
    const view = render(section());

    fireEvent.blur(field());
    view.unmount();

    expect(updateSettingMock).not.toHaveBeenCalled();
  });

  it('clears the setting when the field is emptied', () => {
    given({ scopeSettings: { commitMessageInstructions: 'No body.' } });
    render(section());

    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.blur(field());

    expect(updateSettingMock).toHaveBeenCalledWith('commitMessageInstructions', null);
  });

  it('puts back an inherited value emptied on the project tab, since there is nothing to remove', () => {
    given({ scope: 'project', settings: { commitMessageInstructions: 'No body.' } });
    render(section());

    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.blur(field());

    expect(updateSettingMock).not.toHaveBeenCalled();
    expect(field().value).toBe('No body.');
  });

  it('locks the global field the project overrides', () => {
    given({ overrides: ['commitMessageInstructions'] });
    render(section());

    expect(field()).toBeDisabled();
  });

  it('is off for CLAUDE.md until switched on, and saves the switch', () => {
    render(section());

    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle());

    expect(updateSettingMock).toHaveBeenCalledWith('commitMessageUseClaudeMd', true);
  });

  it('is translated in every locale', () => {
    for (const locale of Object.keys(resources)) {
      const section = (resources as Record<string, any>)[locale].settings.ide.commitMessage;
      for (const text of [
        section?.sectionTitle,
        section?.unavailable,
        section?.instructions?.label,
        section?.instructions?.description,
        section?.instructions?.placeholder,
        section?.useClaudeMd?.label,
        section?.useClaudeMd?.description,
      ]) {
        expect(text, locale).toBeTruthy();
      }
    }
  });

  it('comes into view when the address asks for it, as from the Commit window menu', () => {
    render(section('/settings/ide?section=commit-message&workingDir=%2Fdemo'));

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewMock.mock.contexts[0]).toContainElement(field());
  });

  it('leaves the page where it is when the address does not ask for it', () => {
    render(section('/settings/ide?workingDir=%2Fdemo'));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it('waits for the settings to arrive before coming into view', () => {
    given({ isLoading: true });
    const address = '/settings/ide?section=commit-message';
    const view = render(section(address));
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    given({ isLoading: false });
    view.rerender(section(address));
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);

    // Typing afterwards must not pull the page back again.
    given({ isLoading: false, settings: { commitMessageInstructions: 'x' } });
    view.rerender(section(address));
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });
});
