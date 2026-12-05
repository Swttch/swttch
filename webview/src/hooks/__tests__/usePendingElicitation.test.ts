import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MessageType } from '@/shared';
import { usePendingElicitation } from '../usePendingElicitation';

const listeners = new Map<string, (message: { payload: unknown }) => void>();
vi.mock('@/api/bridge/BridgeClient', () => ({
  getBridgeClient: () => ({
    subscribe: (type: string, listener: (message: { payload: unknown }) => void) => {
      listeners.set(type, listener);
      return () => listeners.delete(type);
    },
  }),
}));
const respondElicitation = vi.fn(async () => {});
vi.mock('@/contexts/ApiContext', () => ({ useApi: () => api }));
const api = { tools: { respondElicitation: (...args: unknown[]) => respondElicitation(...(args as [])) } };
vi.mock('@/hooks/useClearOnSessionLeave', () => ({ useClearOnSessionLeave: () => {} }));

const emit = (payload: unknown, type: string = MessageType.CLI_EVENT) => act(() => listeners.get(type)?.({ payload }));
const ask = (id: string) => ({
  type: 'control_request',
  request_id: id,
  request: { subtype: 'elicitation', mcp_server_name: 'ask', elicitation_id: id },
});

describe('usePendingElicitation', () => {
  beforeEach(() => respondElicitation.mockClear());

  it('holds a request once, however often it is sent, and drops it once answered', () => {
    const { result } = renderHook(() => usePendingElicitation());
    emit(ask('a'));
    emit(ask('a'));
    act(() => result.current.respond('a', 'decline' as never));
    expect(respondElicitation).toHaveBeenCalledWith('a', 'decline', undefined);
    expect(result.current.pending).toBeNull();
    emit(ask('a'));
    expect(result.current.pending).toBeNull();
  });

  it('drops one the CLI withdrew, the server completed, or another screen answered', () => {
    const { result } = renderHook(() => usePendingElicitation());
    emit(ask('a'));
    emit({ type: 'control_cancel_request', request_id: 'a' });
    expect(result.current.pending).toBeNull();
    emit(ask('b'));
    emit({ type: 'system', subtype: 'elicitation_complete', mcp_server_name: 'ask', elicitation_id: 'b' });
    expect(result.current.pending).toBeNull();
    emit(ask('c'));
    emit({ controlRequestId: 'c' }, MessageType.PERMISSION_RESOLVED);
    expect(result.current.pending).toBeNull();
  });

  it('leaves other control requests to their own cards', () => {
    const { result } = renderHook(() => usePendingElicitation());
    emit({ type: 'control_request', request_id: 'x', request: { subtype: 'can_use_tool' } });
    expect(result.current.pending).toBeNull();
  });
});
