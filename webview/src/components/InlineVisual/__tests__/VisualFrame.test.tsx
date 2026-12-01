import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as adapters from '@/adapters';
import { VisualFrame } from '../VisualFrame';
import { VISUAL_FRAME_NAME } from '../visualDocument';

function frameOf(code: string) {
  const view = render(<VisualFrame id="one" toolUseId="toolu_1" title="visual" code={code} done />);
  return view.container.querySelector('iframe') as HTMLIFrameElement;
}

afterEach(() => {
  document.documentElement.classList.remove('dark');
  vi.restoreAllMocks();
});

describe('VisualFrame and the loading of other addresses', () => {
  const host = (cancels: boolean) =>
    vi.spyOn(adapters, 'getAdapter').mockReturnValue({ hostCancelsFrameNavigation: cancels } as adapters.IdeAdapter);

  it('forbids it by a policy of its own in a browser', () => {
    host(false);
    const frame = frameOf('<p>x</p>');
    expect(frame.getAttribute('name')).toBe(VISUAL_FRAME_NAME);
    expect(frame.getAttribute('srcdoc')).toContain('content="frame-src \'none\'"');
  });

  it('leaves it to a host that cancels it, and names the frame for that host', () => {
    host(true);
    const frame = frameOf('<p>x</p>');
    expect(frame.getAttribute('name')).toBe(VISUAL_FRAME_NAME);
    expect(frame.getAttribute('srcdoc')).not.toContain('content="frame-src \'none\'"');
  });
});

describe('VisualFrame and a change of theme', () => {
  it('draws a chart again, as its canvas keeps the colours it read', async () => {
    document.documentElement.classList.add('dark');
    const frame = frameOf('<canvas id="chart"></canvas><script>draw()</script>');
    expect(frame.getAttribute('srcdoc')).toContain('color-scheme:dark');

    act(() => document.documentElement.classList.remove('dark'));

    await waitFor(() => expect(frame.getAttribute('srcdoc')).toContain('color-scheme:light'));
  });

  it('leaves a visual that follows the theme by its styles, with what the person did in it', async () => {
    document.documentElement.classList.add('dark');
    const frame = frameOf('<input value="kept"><script>wire()</script>');
    const loaded = frame.getAttribute('srcdoc');

    act(() => document.documentElement.classList.remove('dark'));

    // The frame is told the new theme instead; its colour scheme following says the change has arrived here.
    await waitFor(() => expect(frame.style.colorScheme).toBe('light'));
    expect(frame.getAttribute('srcdoc')).toBe(loaded);
  });
});
