import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TranscriptViewMenuSection } from '../TranscriptViewMenuSection';

/**
 * #771: below `xs` the ⋮ menu spans the window, so there is no room beside it: the transcript views unfold under their
 * row on a press.
 */

let narrow = true;
const setSessionView = vi.fn().mockResolvedValue(undefined);
const updateSettingWithScope = vi.fn().mockResolvedValue(undefined);

vi.mock('@/hooks/useBelowXs', () => ({ useBelowXs: () => narrow }));
vi.mock('@/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let defaultSettings: Record<string, unknown> = {};
vi.mock('@/contexts/SettingsContext', () => ({ useSettings: () => ({ settings: defaultSettings, updateSettingWithScope }) }));
vi.mock('@/contexts/SessionViewContext', () => ({ useSessionViewOrNull: () => ({ setSessionView }) }));
vi.mock('@/contexts/SessionContext', () => ({ useSessionContextOrNull: () => ({ currentSessionId: 'session-1' }) }));
vi.mock('../../../message-renderers/transcriptViewMode', () => ({ useTranscriptViewMode: () => 'normal' }));

const row = () => screen.getByRole('menuitem', { name: 'sessionHeader.transcriptView.title' });
const views = () => screen.queryAllByRole('menuitemradio');

describe('TranscriptViewMenuSection below xs (#771)', () => {
  beforeEach(() => {
    narrow = true;
    defaultSettings = {};
    setSessionView.mockClear();
    updateSettingWithScope.mockClear();
  });

  it('unfolds the views under the row on a press, and folds them on the next', async () => {
    const user = userEvent.setup();
    const { container } = render(<TranscriptViewMenuSection onPick={vi.fn()} />);
    expect(views()).toHaveLength(0);

    await user.click(row());

    expect(views()).toHaveLength(4);
    expect(views().every((view) => container.contains(view))).toBe(true);
    expect(row().getAttribute('aria-expanded')).toBe('true');

    await user.click(row());

    expect(views()).toHaveLength(0);
  });

  it('keeps the picked view for the session', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<TranscriptViewMenuSection onPick={onPick} />);
    await user.click(row());

    await user.click(screen.getByRole('menuitemradio', { name: 'sessionHeader.transcriptView.verbose' }));

    // The session's own view: no setting changes with it (#777).
    expect(setSessionView).toHaveBeenCalledWith('session-1', 'verbose');
    expect(updateSettingWithScope).not.toHaveBeenCalled();
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('badges the view a new session opens in, apart from the check on the view in use', async () => {
    defaultSettings = { transcriptViewMode: 'classic' };
    const user = userEvent.setup();
    render(<TranscriptViewMenuSection onPick={vi.fn()} />);
    await user.click(row());

    const badged = views().filter((view) => view.textContent?.includes('sessionHeader.transcriptView.defaultBadge'));
    expect(badged).toHaveLength(1);
    expect(badged[0].textContent).toContain('sessionHeader.transcriptView.classic');
    expect(badged[0].getAttribute('aria-checked')).toBe('false');
  });

  it('badges Normal when no setting picks a view', async () => {
    const user = userEvent.setup();
    render(<TranscriptViewMenuSection onPick={vi.fn()} />);
    await user.click(row());

    const badged = views().filter((view) => view.textContent?.includes('sessionHeader.transcriptView.defaultBadge'));
    expect(badged.map((view) => view.textContent)).toEqual([
      'sessionHeader.transcriptView.normalsessionHeader.transcriptView.defaultBadge',
    ]);
  });

  it('opens nothing on a press in a wider window, where the views open beside the row', async () => {
    narrow = false;
    const user = userEvent.setup();
    const { container } = render(<TranscriptViewMenuSection onPick={vi.fn()} />);

    await user.click(row());

    expect(views().some((view) => container.contains(view))).toBe(false);
  });
});
