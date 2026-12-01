import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as adapters from '@/adapters';

const request = vi.hoisted(() => vi.fn());
const chat = vi.hoisted(() => ({ stream: null as unknown }));
vi.mock('@/contexts/ChatStreamContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/ChatStreamContext')>()),
  useChatStreamContextOrNull: () => chat.stream,
}));
vi.mock('@/contexts/SessionContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/SessionContext')>()),
  useSessionContextOrNull: () => ({ inputMode: 'default' }),
}));
vi.mock('@/api/bridge/Bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/bridge/Bridge')>()),
  getBridge: () => ({ request }),
}));
import { VisualFrame } from '../VisualFrame';
import { VISUAL_FRAME_NAME, VISUAL_MESSAGE } from '../visualDocument';
import { MessageType } from '@/shared';


function frameOf(code: string) {
  const view = render(<VisualFrame id="one" toolUseId="toolu_1" title="visual" code={code} done />);
  return view.container.querySelector('iframe') as HTMLIFrameElement;
}

afterEach(() => {
  document.documentElement.classList.remove('dark');
  vi.restoreAllMocks();
  chat.stream = null;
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

// The frame runs code Claude wrote, so what it says about files is only believed as far as the person chose them.
describe('VisualFrame and a file window of the host', () => {
  const sent: Array<{ text: string; paths: string[] }> = [];

  function mount() {
    request.mockResolvedValue({ paths: ['C:/a/photo.png'] });
    chat.stream = {
      isStreaming: false,
      messages: [],
      sendMessage: vi.fn(async (text: string, _mode: unknown, _context: unknown, attachments?: Array<{ absolutePath: string }>) => {
        sent.push({ text, paths: (attachments ?? []).map((attachment) => attachment.absolutePath) });
      }),
      queueMessage: vi.fn(),
    };
    const view = render(<VisualFrame id="files" toolUseId="toolu_files" title="visual" code="<form class='elicit'></form>" done />);
    const frame = view.container.querySelector('iframe') as HTMLIFrameElement;
    const toFrame = vi.spyOn(frame.contentWindow!, 'postMessage');
    const say = (data: Record<string, unknown>) =>
      act(() => {
        window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { mark: VISUAL_MESSAGE, ...data } }));
      });
    return { say, toFrame };
  }

  it('opens the window the message box opens, and hands the frame what was chosen', async () => {
    const { say, toFrame } = mount();
    say({ type: 'pickFiles', field: 0, multiple: true });
    await waitFor(() => expect(toFrame).toHaveBeenCalledWith(
      { mark: VISUAL_MESSAGE, type: 'picked', field: 0, files: [{ name: 'photo.png', path: 'C:/a/photo.png' }] }, '*'));
    expect(request).toHaveBeenCalledWith(MessageType.PICK_FILES, { mode: 'files', multiple: true }, { timeout: null });
  });

  it('attaches only a path the person chose in that window', async () => {
    sent.length = 0;
    const { say, toFrame } = mount();
    say({ type: 'pickFiles', field: 0, multiple: false });
    await waitFor(() => expect(toFrame).toHaveBeenCalledWith(expect.objectContaining({ type: 'picked' }), '*'));
    say({ type: 'answers', text: 'Receipt', files: [{ name: 'photo.png', path: 'C:/a/photo.png' }, { name: 'secret', path: 'C:/Users/me/.ssh/id_rsa' }] });
    await waitFor(() => expect(sent).toEqual([{ text: 'Receipt', paths: ['C:/a/photo.png'] }]));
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
