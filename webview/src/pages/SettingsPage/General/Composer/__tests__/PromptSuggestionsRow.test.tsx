import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const updateSettingMock = vi.fn();
let scopeSettings: Record<string, unknown> = {};

vi.mock('@/contexts/ClaudeSettingsContext', () => ({
  useClaudeSettingsOrNull: () => null,
  useClaudeSettings: () => ({ scope: 'global', settings: scopeSettings, scopeSettings, overrides: [], updateSetting: updateSettingMock }),
}));

vi.mock('@/contexts/SettingsContext', () => ({ useSettingsOrNull: () => null }));

import { PromptSuggestionsRow } from '../PromptSuggestionsRow';

const toggle = () => screen.getByRole('switch', { name: 'Prompt suggestions' });

beforeEach(() => {
  updateSettingMock.mockReset();
  scopeSettings = {};
});

describe('prompt suggestions row', () => {
  it('is on while no file says otherwise, as in the terminal', () => {
    render(<PromptSuggestionsRow />);

    expect(toggle()).toHaveAttribute('aria-checked', 'true');
  });

  it('shows a stored false as off', () => {
    scopeSettings = { promptSuggestionEnabled: false };
    render(<PromptSuggestionsRow />);

    expect(toggle()).toHaveAttribute('aria-checked', 'false');
  });

  it('writes the official Claude setting', () => {
    render(<PromptSuggestionsRow />);

    fireEvent.click(toggle());

    expect(updateSettingMock).toHaveBeenCalledWith('promptSuggestionEnabled', false);
  });
});
