import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { useRef } from 'react';
import { DEFAULT_SETTINGS } from '@/types/settings';
import { useCopyOnSelect } from '../useCopyOnSelect';

let mockSettings: Record<string, unknown>;
vi.mock('@/contexts/SettingsContext', () => ({
  useSettingsOrNull: () => ({ settings: mockSettings }),
}));

function Chat() {
  const ref = useRef<HTMLDivElement>(null);
  useCopyOnSelect(ref);
  return (
    <div ref={ref}>
      <p>an answer</p>
    </div>
  );
}

function highlightAnswer() {
  document.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
  window.getSelection()!.selectAllChildren(document.querySelector('p')!);
  document.dispatchEvent(new Event('selectionchange'));
  document.dispatchEvent(new MouseEvent('pointerup', { button: 0 }));
  vi.advanceTimersByTime(1000);
}

const execCommand = vi.fn(() => true);

beforeEach(() => {
  vi.useFakeTimers();
  execCommand.mockClear();
  document.execCommand = execCommand as unknown as Document['execCommand'];
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
});

describe('useCopyOnSelect (#822)', () => {
  it('copies nothing with the default settings', () => {
    mockSettings = { ...DEFAULT_SETTINGS };
    render(<Chat />);
    highlightAnswer();

    expect(execCommand).not.toHaveBeenCalled();
  });

  it('follows the setting as it is turned on and off', () => {
    mockSettings = { ...DEFAULT_SETTINGS, copyOnSelect: true };
    const view = render(<Chat />);
    highlightAnswer();
    expect(execCommand).toHaveBeenCalledTimes(1);

    mockSettings = { ...DEFAULT_SETTINGS };
    view.rerender(<Chat />);
    highlightAnswer();
    expect(execCommand).toHaveBeenCalledTimes(1);
  });
});
