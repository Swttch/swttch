import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePendingPermissions } from '../usePendingPermissions';
import { MessageType } from '@/shared';

// ---------------------------------------------------------------------------
// Mock bridge
// ---------------------------------------------------------------------------

type BridgeHandler = (msg: { type: string; payload: unknown }) => void;

function createMockBridge() {
  const handlers = new Map<string, Set<BridgeHandler>>();

  const bridge = {
    isConnected: true,
    send: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn((type: string, handler: BridgeHandler) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(handler);
      return () => {
        handlers.get(type)?.delete(handler);
      };
    }),
    request: vi.fn().mockResolvedValue(undefined),
  };

  const emit = (type: string, payload: unknown) => {
    const msg = { type, payload };
    handlers.get(type)?.forEach(h => h(msg));
  };

  return { bridge, emit };
}

// ---------------------------------------------------------------------------
// Mocks for context hooks and BridgeClient singleton
// ---------------------------------------------------------------------------

const mockDeny = vi.fn().mockResolvedValue(undefined);
const mockApprove = vi.fn().mockResolvedValue(undefined);

const mockApproveForSession = vi.fn().mockResolvedValue(undefined);
const mockApproveWithRules = vi.fn().mockResolvedValue(undefined);

const mockApi = {
  tools: {
    deny: mockDeny,
    approve: mockApprove,
    approveForSession: mockApproveForSession,
    approveWithRules: mockApproveWithRules,
  },
};

vi.mock('@/contexts/WorkingDirContext', () => ({
  useWorkingDirOrNull: () => ({ workingDirectory: '/repo' }),
}));
vi.mock('@/contexts/ClaudeSettingsContext', () => ({
  useClaudeHomeDir: () => '/home/me',
}));

vi.mock('@/contexts/ApiContext', () => ({
  useApi: () => mockApi,
}));

let mockSessionId: string | null = 'session-1';
vi.mock('@/contexts/SessionContext', () => ({
  useSessionContext: () => ({ currentSessionId: mockSessionId }),
}));

let mockAllowAll = false;
vi.mock('@/contexts/AllowAllCommandsContext', () => ({
  useAllowAllCommands: () => ({ isEnabled: () => mockAllowAll, setEnabled: vi.fn() }),
}));

let mockBridge: ReturnType<typeof createMockBridge>['bridge'];
let mockEmit: ReturnType<typeof createMockBridge>['emit'];

vi.mock('@/api/bridge/BridgeClient', () => ({
  getBridgeClient: () => mockBridge,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Emit a CLI_EVENT control_request for a Bash tool. */
function emitBashRequest(
  emit: typeof mockEmit,
  opts: {
    controlRequestId?: string;
    toolUseId?: string;
    command?: string;
    suppressAlwaysAllowRule?: boolean;
  } = {},
) {
  const {
    controlRequestId = 'ctrl-1',
    toolUseId = 'tool-1',
    command = 'ls -la',
  } = opts;

  emit(MessageType.CLI_EVENT, {
    type: 'control_request',
    request_id: controlRequestId,
    request: {
      subtype: 'can_use_tool',
      tool_name: 'Bash',
      tool_use_id: toolUseId,
      input: { command },
      ...(opts.suppressAlwaysAllowRule !== undefined && {
        suppress_always_allow_rule: opts.suppressAlwaysAllowRule,
      }),
    },
  });
}

/** Emit a CLI_EVENT control_request for a PowerShell tool. */
function emitPowerShellRequest(
  emit: typeof mockEmit,
  opts: { controlRequestId?: string; toolUseId?: string; command?: string } = {},
) {
  const {
    controlRequestId = 'ctrl-ps',
    toolUseId = 'tool-ps',
    command = 'Get-ChildItem',
  } = opts;

  emit(MessageType.CLI_EVENT, {
    type: 'control_request',
    request_id: controlRequestId,
    request: {
      subtype: 'can_use_tool',
      tool_name: 'PowerShell',
      tool_use_id: toolUseId,
      input: { command },
    },
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('usePendingPermissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const mock = createMockBridge();
    mockBridge = mock.bridge;
    mockEmit = mock.emit;
    mockAllowAll = false;
  });

  describe('a request the backend answered by itself (#761)', () => {
    it('never becomes pending when "settled" arrives before the question, so nothing rings for it', () => {
      const seen: Array<string | null> = [];
      renderHook(() => {
        const state = usePendingPermissions();
        seen.push(state.pending?.controlRequestId ?? null);
        return state;
      });

      act(() => mockEmit(MessageType.PERMISSION_RESOLVED, { toolUseId: 'tool-1', controlRequestId: 'ctrl-1' }));
      act(() => emitBashRequest(mockEmit));

      expect(seen.every((id) => id === null)).toBe(true);
    });
  });

  describe('requests the CLI will not keep a rule for', () => {
    it('records the CLI marker on the pending request', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => emitBashRequest(mockEmit, { suppressAlwaysAllowRule: true }));

      expect(result.current.pending?.suppressAlwaysAllowRule).toBe(true);
    });

    it('treats a request without the marker as one the CLI will keep a rule for', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => emitBashRequest(mockEmit));

      expect(result.current.pending?.suppressAlwaysAllowRule).toBe(false);
    });

    it('answers it without a panel once "Allow all command in this session" is on', () => {
      mockAllowAll = true;
      const { result } = renderHook(() => usePendingPermissions());

      act(() => emitBashRequest(mockEmit, { suppressAlwaysAllowRule: true }));

      expect(mockApprove).toHaveBeenCalledWith('tool-1', 'ctrl-1', { command: 'ls -la' });
      expect(result.current.pending).toBeNull();
    });

    it('still shows the panel for a request the CLI can remember, even with it on', () => {
      mockAllowAll = true;
      const { result } = renderHook(() => usePendingPermissions());

      act(() => emitBashRequest(mockEmit));

      expect(mockApprove).not.toHaveBeenCalled();
      expect(result.current.pending?.controlRequestId).toBe('ctrl-1');
    });

    it('shows the panel when it is off', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => emitBashRequest(mockEmit, { suppressAlwaysAllowRule: true }));

      expect(mockApprove).not.toHaveBeenCalled();
      expect(result.current.pending?.controlRequestId).toBe('ctrl-1');
    });
  });

  describe('deny with reason', () => {
    it('passes reason to api.tools.deny when deny is called with a reason', () => {
      const { result } = renderHook(() => usePendingPermissions());

      // Inject a pending request via bridge
      act(() => {
        emitBashRequest(mockEmit, {
          controlRequestId: 'ctrl-1',
          toolUseId: 'tool-1',
        });
      });

      expect(result.current.pending).not.toBeNull();

      act(() => {
        result.current.deny('ctrl-1', 'Please use echo instead');
      });

      expect(mockDeny).toHaveBeenCalledTimes(1);
      expect(mockDeny).toHaveBeenCalledWith(
        'tool-1',
        'ctrl-1',
        'Please use echo instead',
      );
    });

    it('passes reason correctly when reason contains special characters', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => {
        emitBashRequest(mockEmit, {
          controlRequestId: 'ctrl-2',
          toolUseId: 'tool-2',
        });
      });

      const specialReason = 'Use `git diff` instead of rm -rf /';

      act(() => {
        result.current.deny('ctrl-2', specialReason);
      });

      expect(mockDeny).toHaveBeenCalledWith('tool-2', 'ctrl-2', specialReason);
    });

    it('forwards a multiline reason to api.tools.deny', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => {
        emitBashRequest(mockEmit, {
          controlRequestId: 'ctrl-3',
          toolUseId: 'tool-3',
        });
      });

      const multilineReason = 'line1\nline2\nline3';

      act(() => {
        result.current.deny('ctrl-3', multilineReason);
      });

      expect(mockDeny).toHaveBeenCalledWith('tool-3', 'ctrl-3', multilineReason);
    });
  });

  describe('deny without reason (existing behavior preserved)', () => {
    it('calls api.tools.deny without passing a truthy reason when no reason is provided', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => {
        emitBashRequest(mockEmit, {
          controlRequestId: 'ctrl-no-reason',
          toolUseId: 'tool-no-reason',
        });
      });

      act(() => {
        result.current.deny('ctrl-no-reason');
      });

      expect(mockDeny).toHaveBeenCalledTimes(1);
      const [, , reasonArg] = mockDeny.mock.calls[0];
      // When no reason is given, the reason argument must be falsy (undefined or absent)
      expect(reasonArg).toBeFalsy();
    });

    it('removes the request from pending after deny', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => {
        emitBashRequest(mockEmit, {
          controlRequestId: 'ctrl-rm',
          toolUseId: 'tool-rm',
        });
      });

      expect(result.current.pending).not.toBeNull();

      act(() => {
        result.current.deny('ctrl-rm');
      });

      expect(result.current.pending).toBeNull();
    });
  });

  describe('type signature: deny(controlRequestId, reason?)', () => {
    it('deny function signature accepts an optional second string parameter', () => {
      const { result } = renderHook(() => usePendingPermissions());

      // The deny function must accept (controlRequestId: string, reason?: string)
      // This assertion verifies the TypeScript-level API via runtime call.
      act(() => {
        emitBashRequest(mockEmit, { controlRequestId: 'sig-test', toolUseId: 'sig-tool' });
      });

      // Call with explicit reason — must not throw
      expect(() => {
        act(() => {
          result.current.deny('sig-test', 'some reason');
        });
      }).not.toThrow();
    });
  });

  describe('PowerShell tool', () => {
    it('treats PowerShell as a pending permission with high risk and command description', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => {
        emitPowerShellRequest(mockEmit, {
          controlRequestId: 'ctrl-ps-1',
          toolUseId: 'tool-ps-1',
          command: 'Get-Process | Where-Object CPU -gt 100',
        });
      });

      expect(result.current.pending).not.toBeNull();
      expect(result.current.pending?.toolName).toBe('PowerShell');
      expect(result.current.pending?.riskLevel).toBe('high');
      expect(result.current.pending?.description).toBe(
        'Execute: Get-Process | Where-Object CPU -gt 100',
      );
    });
  });

  // #673: the CLI withdraws a question when the tool use is aborted (the agent that
  // was asking got cancelled). A prompt left up would ask the user about a request
  // that no longer exists.
  describe('a request the CLI withdrew', () => {
    const withdraw = (requestId: string) =>
      mockEmit(MessageType.CLI_EVENT, { type: 'control_cancel_request', request_id: requestId });

    it('drops its prompt', () => {
      const { result } = renderHook(() => usePendingPermissions());
      act(() => emitBashRequest(mockEmit, { controlRequestId: 'ctrl-gone' }));
      expect(result.current.pending?.controlRequestId).toBe('ctrl-gone');

      act(() => withdraw('ctrl-gone'));

      expect(result.current.pending).toBeNull();
    });

    it('leaves another request that is still open', () => {
      const { result } = renderHook(() => usePendingPermissions());
      act(() => {
        emitBashRequest(mockEmit, { controlRequestId: 'ctrl-gone', toolUseId: 'tool-gone' });
        emitBashRequest(mockEmit, { controlRequestId: 'ctrl-open', toolUseId: 'tool-open' });
      });

      act(() => withdraw('ctrl-gone'));

      expect(result.current.pending?.controlRequestId).toBe('ctrl-open');
    });

    it('does not answer the CLI on its own', () => {
      renderHook(() => usePendingPermissions());
      act(() => emitBashRequest(mockEmit, { controlRequestId: 'ctrl-gone' }));

      act(() => withdraw('ctrl-gone'));

      expect(mockApprove).not.toHaveBeenCalled();
      expect(mockDeny).not.toHaveBeenCalled();
    });

    it('ignores a withdrawal of a request it never had, or with no id', () => {
      const { result } = renderHook(() => usePendingPermissions());
      act(() => emitBashRequest(mockEmit, { controlRequestId: 'ctrl-open' }));

      act(() => withdraw('ctrl-unknown'));
      act(() => mockEmit(MessageType.CLI_EVENT, { type: 'control_cancel_request' }));

      expect(result.current.pending?.controlRequestId).toBe('ctrl-open');
    });
  });

  describe('UsePendingPermissionsReturn interface', () => {
    it('deny property on the returned object accepts two arguments', () => {
      const { result } = renderHook(() => usePendingPermissions());

      act(() => {
        emitBashRequest(mockEmit, { controlRequestId: 'iface-ctrl', toolUseId: 'iface-tool' });
      });

      // Verify the function accepts two args without error
      let error: unknown;
      act(() => {
        try {
          result.current.deny('iface-ctrl', 'a reason');
        } catch (e) {
          error = e;
        }
      });

      expect(error).toBeUndefined();
      expect(mockDeny).toHaveBeenCalledWith('iface-tool', 'iface-ctrl', 'a reason');
    });
  });
});

// #761: what goes to the CLI with each allow answer on a file change.
describe('usePendingPermissions — answers that carry permissions', () => {
  function ask(input: Record<string, unknown>, suggestions?: unknown) {
    const view = renderHook(() => usePendingPermissions());
    act(() => {
      mockEmit(MessageType.CLI_EVENT, {
        type: 'control_request',
        request_id: 'ctrl-file',
        request: { subtype: 'can_use_tool', tool_name: 'Write', tool_use_id: 'tool-file', input, permission_suggestions: suggestions },
      });
    });
    return view;
  }

  beforeEach(() => {
    ({ bridge: mockBridge, emit: mockEmit } = createMockBridge());
    mockApprove.mockClear();
    mockApproveForSession.mockClear();
    mockApproveWithRules.mockClear();
  });

  it('allows the edit tools for the session on an ordinary file', () => {
    const { result } = ask({ file_path: '/repo/src/a.ts' });
    act(() => result.current.approveForSession('ctrl-file'));
    expect(mockApproveForSession).toHaveBeenCalledWith('tool-file', 'Write', 'ctrl-file', { file_path: '/repo/src/a.ts' });
    expect(mockApproveWithRules).not.toHaveBeenCalled();
  });

  it('allows the .claude folder instead for a file in it', () => {
    const { result } = ask({ file_path: '/repo/.claude/a.md' });
    act(() => result.current.approveForSession('ctrl-file'));
    expect(mockApproveWithRules).toHaveBeenCalledWith(
      'tool-file',
      [{ type: 'addRules', rules: [{ toolName: 'Edit', ruleContent: '/.claude/**' }], behavior: 'allow', destination: 'session' }],
      'ctrl-file',
      { file_path: '/repo/.claude/a.md' },
    );
    expect(mockApproveForSession).not.toHaveBeenCalled();
  });

  it('sends the suggested folder with "accept edits", and only that', () => {
    const { result } = ask({ file_path: '/outside/a.md' }, [
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { type: 'addDirectories', directories: ['/outside'], destination: 'session' },
    ]);
    act(() => result.current.approveAcceptEdits('ctrl-file'));
    expect(mockApproveWithRules).toHaveBeenCalledWith(
      'tool-file',
      [{ type: 'addDirectories', directories: ['/outside'], destination: 'session' }],
      'ctrl-file',
      { file_path: '/outside/a.md' },
    );
  });

  it('is a plain approval for "accept edits" where the CLI suggested no folder', () => {
    const { result } = ask({ file_path: '/repo/src/a.ts' }, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
    act(() => result.current.approveAcceptEdits('ctrl-file'));
    expect(mockApprove).toHaveBeenCalledWith('tool-file', 'ctrl-file', { file_path: '/repo/src/a.ts' });
    expect(mockApproveWithRules).not.toHaveBeenCalled();
  });
});

// The screen can move to another chat while a question waits. The question belongs to the chat that asked it (#777).
describe('usePendingPermissions — a question and the chat that asked it', () => {
  beforeEach(() => {
    const mock = createMockBridge();
    mockBridge = mock.bridge;
    mockEmit = mock.emit;
    mockSessionId = 'session-1';
    mockAllowAll = false;
  });

  it('does not follow the screen to another chat, and returns when that chat sends it again', () => {
    const { result, rerender } = renderHook(() => usePendingPermissions());
    act(() => emitBashRequest(mockEmit));
    expect(result.current.pending?.controlRequestId).toBe('ctrl-1');

    mockSessionId = 'session-2';
    rerender();
    expect(result.current.pending).toBeNull();

    // Back again: the backend sends what is still unanswered to a screen that opens the chat.
    mockSessionId = 'session-1';
    rerender();
    act(() => emitBashRequest(mockEmit));
    expect(result.current.pending?.controlRequestId).toBe('ctrl-1');
  });

  it('does not follow the screen to a new, empty chat', () => {
    const { result, rerender } = renderHook(() => usePendingPermissions());
    act(() => emitBashRequest(mockEmit));

    mockSessionId = null;
    rerender();
    expect(result.current.pending).toBeNull();
  });

  it('stays when the new chat on screen gets its id', () => {
    mockSessionId = null;
    const { result, rerender } = renderHook(() => usePendingPermissions());
    act(() => emitBashRequest(mockEmit));

    mockSessionId = 'session-new';
    rerender();
    expect(result.current.pending?.controlRequestId).toBe('ctrl-1');
  });
});
