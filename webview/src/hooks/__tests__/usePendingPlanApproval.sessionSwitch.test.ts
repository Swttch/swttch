import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePendingPlanApproval } from '../usePendingPlanApproval';
import { MessageType } from '@/shared';

type Handler = (msg: { type: string; payload: unknown }) => void;
const handlers = new Set<Handler>();
const bridge = {
  subscribe: (type: string, handler: Handler) => {
    if (type === MessageType.CLI_EVENT) handlers.add(handler);
    return () => handlers.delete(handler);
  },
};
vi.mock('@/api/bridge/BridgeClient', () => ({ getBridgeClient: () => bridge }));
vi.mock('@/contexts/ApiContext', () => ({
  useApi: () => ({ tools: { approve: vi.fn().mockResolvedValue(undefined), deny: vi.fn().mockResolvedValue(undefined) } }),
}));
let mockSessionId: string | null = 'session-1';
vi.mock('@/contexts/SessionContext', () => ({
  useSessionContext: () => ({ currentSessionId: mockSessionId }),
}));

const askToLeavePlanMode = () =>
  handlers.forEach((handler) =>
    handler({
      type: MessageType.CLI_EVENT,
      payload: {
        type: 'control_request',
        request_id: 'plan-1',
        request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', tool_use_id: 'tool-1', input: { plan: 'Do it' } },
      },
    }),
  );

// A plan waits in the chat that proposed it, whatever chat the screen shows (#777).
describe('usePendingPlanApproval — a plan and the chat that proposed it', () => {
  beforeEach(() => {
    handlers.clear();
    mockSessionId = 'session-1';
  });

  it('does not follow the screen to another chat, and returns when that chat sends it again', () => {
    const { result, rerender } = renderHook(() => usePendingPlanApproval());
    act(askToLeavePlanMode);
    expect(result.current.pending?.controlRequestId).toBe('plan-1');

    mockSessionId = 'session-2';
    rerender();
    expect(result.current.pending).toBeNull();

    mockSessionId = 'session-1';
    rerender();
    act(askToLeavePlanMode);
    expect(result.current.pending?.controlRequestId).toBe('plan-1');
  });

  it('stays when the new chat on screen gets its id', () => {
    mockSessionId = null;
    const { result, rerender } = renderHook(() => usePendingPlanApproval());
    act(askToLeavePlanMode);

    mockSessionId = 'session-new';
    rerender();
    expect(result.current.pending?.controlRequestId).toBe('plan-1');
  });
});
