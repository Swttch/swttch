import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VISUAL_MESSAGE } from '@/components/InlineVisual/visualDocument';
import { SHOW_WIDGET_TOOL, VISUAL_READ_ME_TOOL } from '@/components/InlineVisual/visualTools';
import { filePreviewPaneStore } from '@/utils/filePreviewPaneStore';
import type { LoadedMessageDto } from '@/types';
import { buildSegments } from '../../../../transcript/buildSegments';
import { isAlwaysVisibleTool } from '../../../hideToolCalls';
import { ToolRendererMap } from '../..';

const chat = vi.hoisted(() => ({ isStreaming: false, sendMessage: vi.fn(), queueMessage: vi.fn() }));
vi.mock('@/contexts/ChatStreamContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/ChatStreamContext')>()),
  useChatStreamContextOrNull: () => chat,
}));
vi.mock('@/contexts/SessionContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/SessionContext')>()),
  useSessionContextOrNull: () => ({ inputMode: 'default', currentSessionId: null }),
}));

afterEach(() => {
  chat.isStreaming = false;
  chat.sendMessage.mockClear();
  chat.queueMessage.mockClear();
  act(() => filePreviewPaneStore.close());
  vi.unstubAllGlobals();
});

const input = { title: 'monthly_visitors', widget_code: '<p>chart</p>', loading_messages: ['Drawing bars'] };
const answered = { type: 'user', toolUseResult: [{ type: 'text', text: 'drawn' }] } as unknown as LoadedMessageDto;

function draw(result?: LoadedMessageDto, name = SHOW_WIDGET_TOOL, args: Record<string, unknown> = input) {
  const Renderer = ToolRendererMap.get(name)!;
  const toolUse = { type: 'tool_use', id: 'toolu_1', name, input: args };
  return render(<Renderer toolUse={toolUse as never} toolResult={result} message={{ isStreaming: false } as LoadedMessageDto} />);
}

const frame = () => document.querySelector('iframe') as HTMLIFrameElement | null;

/** A message from the visual's frame, as the browser delivers it. */
function fromFrame(data: Record<string, unknown>) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { mark: VISUAL_MESSAGE, ...data }, source: frame()!.contentWindow }));
  });
}

const acting = (isActive: boolean) => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { userActivation: { isActive } }));

describe('a visual Claude drew', () => {
  it('is drawn in a frame that can run its scripts and reach nothing else', () => {
    draw(answered);
    expect(screen.getByRole('button', { name: 'Made a visual' })).toBeTruthy();
    expect(frame()!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame()!.getAttribute('srcdoc')).toContain("default-src 'none'");
  });

  it('is being made while its turn runs, with no way to the pane yet', () => {
    chat.isStreaming = true;
    draw(undefined);
    expect(screen.getByRole('button', { name: 'Making a visual' })).toBeTruthy();
    const toPane = screen.getByRole('button', { name: 'Show in another pane', hidden: true });
    expect(toPane.closest('.invisible')).not.toBeNull();
  });

  it('is only named, not reported as made, when its turn ended with no answer', () => {
    draw(undefined);
    expect(screen.getByRole('button', { name: 'Visual from Claude' })).toBeTruthy();
  });

  it('says it failed and why, with no frame', () => {
    draw({ type: 'user', toolUseResult: 'Error: widget_code is empty', message: { content: [{ type: 'tool_result', is_error: true, content: 'widget_code is empty' }] } } as unknown as LoadedMessageDto);
    expect(screen.getByRole('button', { name: 'Failed to make a visual' })).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it('stays loaded while folded', () => {
    draw(answered);
    const loaded = frame();
    fireEvent.click(screen.getByRole('button', { name: 'Hide visual' }));
    expect(frame()).toBe(loaded);
    expect(loaded!.closest('[data-inline-visual-card]')!.className).toContain('hidden');
  });

  it('moves to the pane and back', () => {
    draw(answered);
    fireEvent.click(screen.getByRole('button', { name: 'Show in another pane' }));
    expect(filePreviewPaneStore.get()?.visual).toEqual({ id: 'toolu_1', title: 'monthly_visitors', code: '<p>chart</p>' });
    expect(screen.getByText('Showing in another pane')).toBeTruthy();
    expect(frame()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show here' }));
    expect(filePreviewPaneStore.get()).toBeNull();
    expect(frame()).not.toBeNull();
  });

  it('sends a message for the person only in answer to something they did', () => {
    draw(answered);
    acting(false);
    fromFrame({ type: 'prompt', text: 'March details' });
    expect(chat.sendMessage).not.toHaveBeenCalled();
    acting(true);
    fromFrame({ type: 'prompt', text: 'March details' });
    expect(chat.sendMessage).toHaveBeenCalledWith('March details', 'default', undefined, undefined);
  });

  it('queues that message while a reply is being written', () => {
    chat.isStreaming = true;
    draw(answered);
    acting(true);
    fromFrame({ type: 'prompt', text: 'March details' });
    expect(chat.queueMessage).toHaveBeenCalledWith('March details', undefined);
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });

  it('ignores a message that is not from its own frame', () => {
    draw(answered);
    acting(true);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { mark: VISUAL_MESSAGE, type: 'prompt', text: 'x' }, source: window }));
    });
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });

  it('takes the height its frame reports', () => {
    draw(answered);
    fromFrame({ type: 'size', height: 321 });
    expect(frame()!.style.height).toBe('321px');
  });

  it('is part of the reply: shown with tool calls hidden, and drawn on its own in the transcript', () => {
    expect(isAlwaysVisibleTool(SHOW_WIDGET_TOOL)).toBe(true);
    const call = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} });
    const entry = { type: 'assistant', uuid: 'a', message: { content: [call('1', VISUAL_READ_ME_TOOL), call('2', SHOW_WIDGET_TOOL)] } };
    expect(buildSegments([entry as unknown as LoadedMessageDto]).map((segment) => segment.kind)).toEqual(['tools', 'card']);
  });

  it('reads the guidelines as a line that shows none of their text', () => {
    draw({ type: 'user', toolUseResult: [{ type: 'text', text: '# Inline visuals' }] } as unknown as LoadedMessageDto, VISUAL_READ_ME_TOOL, {});
    expect(screen.getByText('Read visual guidelines')).toBeTruthy();
    expect(screen.queryByText(/Inline visuals/)).toBeNull();
  });
});
