import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { LoadedMessageType } from '../../../dto/common';
import type { LoadedMessageDto } from '../../../types';

/**
 * A send switches the follow back on, so that its reply is followed. A page of older messages that brings in the newest
 * send of a long reply is not a send: taken for one, it threw the reader to the bottom of the chat (#747).
 */

const rearmKeys: Array<string | null> = [];
vi.mock('@/hooks/useAutoScroll', () => ({
  useAutoScroll: (options: { rearmKey: string | null }) => {
    rearmKeys.push(options.rearmKey);
    return { scrollRef: { current: null }, handleScroll: () => {} };
  },
}));
vi.mock('@/hooks/useWheelScrollSpeed', () => ({ useWheelScrollSpeed: () => {} }));

import { useChatAutoScroll } from '../useChatAutoScroll';

function send(uuid: string): LoadedMessageDto {
  return { type: LoadedMessageType.User, uuid, message: { role: 'user', content: 'do it' } } as unknown as LoadedMessageDto;
}

function step(uuid: string): LoadedMessageDto {
  return { type: LoadedMessageType.Assistant, uuid } as LoadedMessageDto;
}

function chat(initial: LoadedMessageDto[]) {
  const view = renderHook(({ session, messages }) => useChatAutoScroll(session, messages, false), {
    initialProps: { session: 'one', messages: initial },
  });
  return {
    show: (messages: LoadedMessageDto[], session = 'one') => view.rerender({ session, messages }),
    key: () => rearmKeys[rearmKeys.length - 1],
  };
}

describe('useChatAutoScroll: what counts as a send', () => {
  beforeEach(() => {
    rearmKeys.length = 0;
  });

  it('is not a page of older messages that brings in the send a long reply answers', () => {
    // The newest page of a long reply holds no send.
    const view = chat([step('a3'), step('a4')]);
    expect(view.key()).toBeNull();

    view.show([send('u1'), step('a1'), step('a2'), step('a3'), step('a4')]);

    expect(view.key()).toBeNull();
  });

  it('is a message sent after that', () => {
    const view = chat([step('a3'), step('a4')]);
    view.show([send('u1'), step('a1'), step('a2'), step('a3'), step('a4')]);

    view.show([send('u1'), step('a1'), step('a2'), step('a3'), step('a4'), send('u2')]);

    expect(view.key()).toBe('u2');
  });

  it('is a message sent while the send before it is not held', () => {
    const view = chat([step('a3'), step('a4')]);

    view.show([step('a3'), step('a4'), send('u2'), step('placeholder')]);

    expect(view.key()).toBe('u2');
  });

  it('keeps the send it saw when a page of older messages arrives', () => {
    const view = chat([send('u2'), step('a5')]);
    expect(view.key()).toBe('u2');

    view.show([send('u1'), step('a1'), send('u2'), step('a5')]);

    expect(view.key()).toBe('u2');
  });

  it('is the newest send of a conversation that has just been opened', () => {
    const view = chat([]);

    view.show([send('u1'), step('a1')]);

    expect(view.key()).toBe('u1');
  });

  it('starts over with another conversation', () => {
    const view = chat([send('u1'), step('a1')]);

    view.show([], 'two');
    view.show([send('v1'), step('b1')], 'two');

    expect(view.key()).toBe('v1');
  });

  it('is the send of a newest page that replaced everything held', () => {
    const view = chat([send('u1'), step('a1')]);

    view.show([send('u7'), step('a9')]);

    expect(view.key()).toBe('u7');
  });
});
