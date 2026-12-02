import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { JetBrainsBridge, parseClipboardResult, parseProjectRoots, redactRpcLog } from '../jetbrains-bridge';
import { MessageType } from '../../shared';
import { mkdtemp, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import * as settings from '../../core/features/settings';
import * as winJob from '../../core/win-job';
import * as systemFileDialog from '../system-file-dialog';

type MsgHandler = (data: Buffer) => void;
type CloseHandler = () => void;

function createMockWs() {
  const handlers: { message?: MsgHandler; close?: CloseHandler } = {};
  const ws = {
    readyState: 1,
    send: vi.fn(),
    on: vi.fn((event: string, cb: MsgHandler | CloseHandler) => {
      if (event === 'message') handlers.message = cb as MsgHandler;
      if (event === 'close') handlers.close = cb as CloseHandler;
    }),
    // test helpers
    emitMessage: (obj: unknown) =>
      handlers.message?.(Buffer.from(JSON.stringify(obj))),
    emitClose: () => handlers.close?.(),
  };
  return ws as typeof ws & { emitMessage: (o: unknown) => void; emitClose: () => void };
}

function registerRoots(ws: ReturnType<typeof createMockWs>, roots: string[]) {
  ws.emitMessage({ jsonrpc: '2.0', method: 'REGISTER_PROJECT_ROOTS', params: { roots } });
}

/** The JSON-RPC method name sent on the wire for a given request. */
function sentMethod(ws: ReturnType<typeof createMockWs>): string | undefined {
  const call = ws.send.mock.calls[0]?.[0];
  return call ? (JSON.parse(call) as { method: string }).method : undefined;
}

describe('parseProjectRoots', () => {
  it('extracts a string array', () => {
    expect(parseProjectRoots({ roots: ['/a', '/b'] })).toEqual(['/a', '/b']);
  });
  it('drops non-string and empty entries', () => {
    expect(parseProjectRoots({ roots: ['/a', 1, '', null] })).toEqual(['/a']);
  });
  it('returns [] when absent or malformed', () => {
    expect(parseProjectRoots(undefined)).toEqual([]);
    expect(parseProjectRoots({})).toEqual([]);
    expect(parseProjectRoots({ roots: 'oops' })).toEqual([]);
  });
});

describe('JetBrainsBridge.isConnected', () => {
  it('is false with no RPC client, true once an open client connects', () => {
    const bridge = new JetBrainsBridge();
    expect(bridge.isConnected()).toBe(false);

    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    expect(bridge.isConnected()).toBe(true);
  });

  it('is false again after the only client disconnects', () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    ws.emitClose();
    expect(bridge.isConnected()).toBe(false);
  });

  it('ignores a client whose socket is not open', () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    ws.readyState = 3; // CLOSED
    bridge.addRpcClient(ws as never);
    expect(bridge.isConnected()).toBe(false);
  });
});

describe('JetBrainsBridge cross-IDE routing', () => {
  it('routes a request to the IDE that owns the path', async () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    registerRoots(wsA, ['/projA']);
    registerRoots(wsB, ['/projB']);

    const pending = bridge
      .openDiff({ filePath: '/projB/src/x.ts', oldContent: '', newContent: '' })
      .catch(() => {}); // request resolves only on a response; we assert the send target

    expect(wsB.send).toHaveBeenCalledTimes(1);
    expect(wsA.send).not.toHaveBeenCalled();
    expect(sentMethod(wsB)).toBe('OPEN_DIFF');
    await Promise.resolve();
    void pending;
  });

  it('does not record project roots as a normal notification request', () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    const handler = vi.fn();
    bridge.onNotification('REGISTER_PROJECT_ROOTS', handler);
    bridge.addRpcClient(ws as never);
    registerRoots(ws, ['/projA']);
    // The built-in interception must consume it, not the user handler.
    expect(handler).not.toHaveBeenCalled();
  });

  it('falls back to the remaining client after the owner disconnects', async () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    registerRoots(wsA, ['/projA']);
    registerRoots(wsB, ['/projB']);

    wsB.emitClose(); // owner of /projB goes away

    const pending = bridge
      .openFile('/projB/src/x.ts')
      .catch(() => {});

    // Only wsA remains open → it receives the request as a fallback.
    expect(wsA.send).toHaveBeenCalledTimes(1);
    expect(sentMethod(wsA)).toBe('OPEN_FILE');
    await Promise.resolve();
    void pending;
  });

  it('rejects when no client is connected', async () => {
    const bridge = new JetBrainsBridge();
    await expect(bridge.openFile('/x.ts')).rejects.toThrow(/No RPC client connected/);
  });
});

/** Parse the JSON-RPC message at call index [callIdx] sent to [ws]. */
function sentMessage(
  ws: ReturnType<typeof createMockWs>,
  callIdx = 0,
): { jsonrpc: string; method?: string; params?: Record<string, unknown>; id?: string } | undefined {
  const call = ws.send.mock.calls[callIdx]?.[0];
  return call ? JSON.parse(call) : undefined;
}

describe('JetBrainsBridge.pushHostMode', () => {
  it('sends a HOST_MODE_CHANGED JSON-RPC notification (no id) to a single client', () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    ws.send.mockClear(); // ignore any connect-time push

    bridge.pushHostMode('tool-window', ws as never);

    expect(ws.send).toHaveBeenCalledTimes(1);
    const msg = sentMessage(ws);
    expect(msg?.method).toBe(MessageType.HOST_MODE_CHANGED);
    expect(msg?.params).toEqual({ hostMode: 'tool-window' });
    // A notification carries NO id (so Kotlin never tries to reply).
    expect(msg?.id).toBeUndefined();
  });

  it('broadcasts to every connected client when no target ws is given', () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    wsA.send.mockClear();
    wsB.send.mockClear();

    bridge.pushHostMode('editor-tab');

    expect(sentMessage(wsA)?.method).toBe(MessageType.HOST_MODE_CHANGED);
    expect(sentMessage(wsA)?.params).toEqual({ hostMode: 'editor-tab' });
    expect(sentMessage(wsB)?.params).toEqual({ hostMode: 'editor-tab' });
  });
});

describe('JetBrainsBridge connect-time hostMode push', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('pushes the current hostMode to a newly connected RPC client', async () => {
    vi.spyOn(settings, 'readSettingsFile').mockResolvedValue({ hostMode: 'tool-window' });

    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);

    // The connect-time push reads settings asynchronously; let microtasks drain.
    await vi.waitFor(() => {
      expect(ws.send).toHaveBeenCalled();
    });

    const msg = sentMessage(ws);
    expect(msg?.method).toBe(MessageType.HOST_MODE_CHANGED);
    expect(msg?.params).toEqual({ hostMode: 'tool-window' });
  });

  // An IDE announces the projects it serves only AFTER the socket is up, so the
  // connect-time push above can only carry the global value. Once the roots
  // arrive we know which project's settings apply, so the merged value must be
  // pushed again — otherwise a project that overrides hostMode never takes
  // effect on the IDE side (issue #7).
  it('re-pushes the merged hostMode once the client announces its project roots', async () => {
    vi.spyOn(settings, 'readSettingsFile').mockResolvedValue({ hostMode: 'editor-tab' });
    vi.spyOn(settings, 'readMergedSettings').mockResolvedValue({
      settings: { hostMode: 'tool-window' },
      overrides: ['hostMode'],
    });

    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    await vi.waitFor(() => expect(ws.send).toHaveBeenCalled());
    ws.send.mockClear();

    registerRoots(ws, ['/home/u/proj']);

    await vi.waitFor(() => expect(ws.send).toHaveBeenCalled());
    const msg = sentMessage(ws);
    expect(msg?.method).toBe(MessageType.HOST_MODE_CHANGED);
    expect(msg?.params).toEqual({ hostMode: 'tool-window' });
    expect(settings.readMergedSettings).toHaveBeenCalledWith('/home/u/proj');
  });

  it('does not re-push when the client announces no roots', async () => {
    vi.spyOn(settings, 'readSettingsFile').mockResolvedValue({ hostMode: 'editor-tab' });
    const merged = vi.spyOn(settings, 'readMergedSettings');

    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    await vi.waitFor(() => expect(ws.send).toHaveBeenCalled());
    ws.send.mockClear();

    registerRoots(ws, []);

    expect(merged).not.toHaveBeenCalled();
    expect(ws.send).not.toHaveBeenCalled();
  });
});

// A project-scoped hostMode must reach only the IDE windows serving that
// project. Pushing it to every client would flip the chat host in unrelated
// projects — the same "my setting changed by itself" symptom issue #7 reports.
describe('JetBrainsBridge.pushHostMode project targeting', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(settings, 'readSettingsFile').mockResolvedValue({ hostMode: 'editor-tab' });
  });

  it('pushes to only the clients serving the given project root', async () => {
    const bridge = new JetBrainsBridge();
    const a = createMockWs();
    const b = createMockWs();
    bridge.addRpcClient(a as never);
    bridge.addRpcClient(b as never);
    await vi.waitFor(() => {
      expect(a.send).toHaveBeenCalled();
      expect(b.send).toHaveBeenCalled();
    });
    registerRoots(a, ['/home/u/alpha']);
    registerRoots(b, ['/home/u/beta']);
    a.send.mockClear();
    b.send.mockClear();

    bridge.pushHostModeForProject('tool-window', '/home/u/alpha');

    expect(sentMessage(a)?.params).toEqual({ hostMode: 'tool-window' });
    expect(b.send).not.toHaveBeenCalled();
  });

  // A global save reaches every window, but a window whose project chose its own host must keep it (#713).
  it('tells each window the value that applies to its own project on a global save', async () => {
    vi.spyOn(settings, 'readMergedSettings').mockImplementation(async (path?: string) => ({
      settings: { hostMode: path === '/home/u/alpha' ? 'editor-tab' : 'tool-window' },
      overrides: path === '/home/u/alpha' ? ['hostMode'] : [],
    }));
    const bridge = new JetBrainsBridge();
    const a = createMockWs();
    const b = createMockWs();
    bridge.addRpcClient(a as never);
    bridge.addRpcClient(b as never);
    await vi.waitFor(() => {
      expect(a.send).toHaveBeenCalled();
      expect(b.send).toHaveBeenCalled();
    });
    registerRoots(a, ['/home/u/alpha']);
    registerRoots(b, ['/home/u/beta']);
    await vi.waitFor(() => {
      expect(a.send.mock.calls.length).toBeGreaterThan(1);
      expect(b.send.mock.calls.length).toBeGreaterThan(1);
    });
    a.send.mockClear();
    b.send.mockClear();

    bridge.pushHostModeForProject('tool-window', undefined);

    await vi.waitFor(() => {
      expect(a.send).toHaveBeenCalled();
      expect(b.send).toHaveBeenCalled();
    });
    expect(sentMessage(a)?.params).toEqual({ hostMode: 'editor-tab' });
    expect(sentMessage(b)?.params).toEqual({ hostMode: 'tool-window' });
  });

  it('gives a window that has not announced a project the global value', async () => {
    const bridge = new JetBrainsBridge();
    const a = createMockWs();
    bridge.addRpcClient(a as never);
    await vi.waitFor(() => expect(a.send).toHaveBeenCalled());
    a.send.mockClear();

    bridge.pushHostModeForProject('tool-window', undefined);

    expect(sentMessage(a)?.params).toEqual({ hostMode: 'tool-window' });
  });
});

// The bundle identifier decides where a click on the OS banner lands. The IDE
// is the only side that knows it, so it has to survive the JSON-RPC hop intact.
describe('JetBrainsBridge.showNotification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(settings, 'readSettingsFile').mockResolvedValue({ hostMode: 'editor-tab' });
  });

  /** A bridge with one connected client whose connect-time push has been drained. */
  async function connectOneClient() {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    await vi.waitFor(() => expect(ws.send).toHaveBeenCalled());
    ws.send.mockClear();
    return { bridge, ws };
  }

  /** Answer the request the bridge just sent with [result], as the IDE would. */
  async function answerWith(
    ws: ReturnType<typeof createMockWs>,
    result: Record<string, unknown>,
  ): Promise<void> {
    await vi.waitFor(() => expect(ws.send).toHaveBeenCalled());
    ws.emitMessage({ jsonrpc: '2.0', id: sentMessage(ws)?.id, result });
  }

  it('carries the IDE bundle identifier back to the caller', async () => {
    const { bridge, ws } = await connectOneClient();

    const outcome = bridge.showNotification({ title: 'My session', body: 'Response complete' });
    await answerWith(ws, {
      shown: true,
      ideFocused: false,
      activateBundleId: 'com.jetbrains.WebStorm',
    });

    await expect(outcome).resolves.toEqual({
      shown: true,
      ideFocused: false,
      activateBundleId: 'com.jetbrains.WebStorm',
    });
  });

  it('leaves the identifier undefined when the IDE omits it (any host but macOS)', async () => {
    const { bridge, ws } = await connectOneClient();

    const outcome = bridge.showNotification({ title: 'My session', body: 'Response complete' });
    await answerWith(ws, { shown: true, ideFocused: false });

    await expect(outcome).resolves.toEqual({
      shown: true,
      ideFocused: false,
      activateBundleId: undefined,
    });
  });

  it('drops an empty identifier instead of handing it to the notifier', async () => {
    const { bridge, ws } = await connectOneClient();

    const outcome = bridge.showNotification({ title: 'My session', body: 'Response complete' });
    await answerWith(ws, { shown: true, ideFocused: false, activateBundleId: '' });

    await expect(outcome).resolves.toEqual({
      shown: true,
      ideFocused: false,
      activateBundleId: undefined,
    });
  });
});

describe('redactRpcLog', () => {
  const req = (method: string, params: Record<string, unknown>) =>
    ({ jsonrpc: '2.0' as const, id: 'rpc-7', method, params });

  it('keeps the text of a SET_PRIMARY_SELECTION out of the log and reports only its length', () => {
    const out = redactRpcLog(req(MessageType.SET_PRIMARY_SELECTION, { text: 'my secret words', workingDir: '/p' }));
    expect(out).not.toContain('secret');
    expect(out).toContain('<redacted:15 chars>');
    expect(out).toContain('"workingDir":"/p"');
  });

  it('keeps copied clipboard text out of the log and reports only its length', () => {
    const out = redactRpcLog(req(MessageType.SET_CLIPBOARD, { text: 'clipboard secret', workingDir: '/p' }));
    expect(out).not.toContain('clipboard secret');
    expect(out).toContain('<redacted:16 chars>');
    expect(out).toContain('"workingDir":"/p"');
  });

  it('masks the pairing code carried in an OPEN_URL url', () => {
    const url =
      'http://localhost:33741/sessions/abc?workingDir=%2F%2Fwsl.localhost%2FUbuntu&pair=23C0UmxnhcediFn6MRYLr_a-I9kDBtxt';
    const out = redactRpcLog(req('OPEN_URL', { url }));
    expect(out).not.toContain('23C0UmxnhcediFn6MRYLr_a-I9kDBtxt');
    expect(out).toContain('pair=<redacted>');
  });

  it('masks a pairing code that is the first query param', () => {
    const out = redactRpcLog(req('OPEN_URL', { url: 'https://x.trycloudflare.com/?pair=SECRET123' }));
    expect(out).not.toContain('SECRET123');
    expect(out).toContain('pair=<redacted>');
  });

  it('defensively masks a token query param too', () => {
    const out = redactRpcLog(req('OPEN_URL', { url: 'http://h/p?token=deadbeefcafe' }));
    expect(out).not.toContain('deadbeefcafe');
    expect(out).toContain('token=<redacted>');
  });

  it('preserves non-secret fields (method, id, workingDir)', () => {
    const out = redactRpcLog(
      req('OPEN_URL', { url: 'http://localhost:33741/s?workingDir=%2Fhome%2Fu&pair=abc' }),
    );
    expect(out).toContain('"method":"OPEN_URL"');
    expect(out).toContain('"id":"rpc-7"');
    expect(out).toContain('workingDir=%2Fhome%2Fu');
  });

  it('leaves a request without secrets structurally intact', () => {
    const r = req('GET_IDE_ROOT', { workingDir: '//wsl.localhost/Ubuntu/home/yhk/proj' });
    expect(redactRpcLog(r)).toBe(JSON.stringify(r));
  });
});

/**
 * The IDE routes a JSON-RPC message by whether it carries an `id`.
 *
 * A message without one never reaches the RPC dispatcher: it is handed to a
 * separate notification callback instead. So anything the IDE answers in its
 * dispatcher has to be sent AS A REQUEST, however empty the answer is.
 *
 * This is not theoretical. focusSession was written as a notification, the IDE
 * never heard it, and clicking a desktop banner did nothing at all — with no
 * error anywhere, because dropping a notification nobody handles is normal.
 */
describe('JetBrainsBridge.focusSession', () => {
  it('sends a request, since a notification would never reach the IDE dispatcher', () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);

    void bridge.focusSession({ panelId: 'panel-7' }).catch(() => {});

    expect(ws.send).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((ws.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string);
    expect(sent.method).toBe('FOCUS_SESSION');
    expect(sent.params).toEqual({ panelId: 'panel-7' });
    // The id is the whole point: without it the IDE files this under
    // notifications and the dispatcher never sees it.
    expect(sent.id).toBeTruthy();
  });
});

describe('JetBrainsBridge.setPrimarySelection', () => {
  it('sends a request carrying the selected text, since a notification would never reach the IDE dispatcher', () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);

    void bridge.setPrimarySelection({ text: 'model', workingDir: '/proj' }).catch(() => {});

    expect(ws.send).toHaveBeenCalledTimes(1);
    const sent = sentMessage(ws);
    expect(sent?.method).toBe(MessageType.SET_PRIMARY_SELECTION);
    expect(sent?.params).toEqual({ text: 'model', workingDir: '/proj' });
    expect(sent?.id).toBeTruthy();
  });

  it('goes to the IDE that serves the project, so the buffer is filled on the screen being used', () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    registerRoots(wsA, ['/projA']);
    registerRoots(wsB, ['/projB']);

    void bridge.setPrimarySelection({ text: 'model', workingDir: '/projB/src' }).catch(() => {});

    expect(wsB.send).toHaveBeenCalledTimes(1);
    expect(wsA.send).not.toHaveBeenCalled();
    expect(sentMethod(wsB)).toBe(MessageType.SET_PRIMARY_SELECTION);
  });
});

describe('JetBrainsBridge.getPrimarySelection', () => {
  it('sends a request naming the project, and goes to the IDE that serves it', () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    registerRoots(wsA, ['/projA']);
    registerRoots(wsB, ['/projB']);

    void bridge.getPrimarySelection({ workingDir: '/projB/src' }).catch(() => {});

    expect(wsB.send).toHaveBeenCalledTimes(1);
    expect(wsA.send).not.toHaveBeenCalled();
    const sent = sentMessage(wsB);
    expect(sent?.method).toBe(MessageType.GET_PRIMARY_SELECTION);
    expect(sent?.params).toEqual({ workingDir: '/projB/src' });
    expect(sent?.id).toBeTruthy();
  });
});

describe('JetBrainsBridge.getClipboard', () => {
  it('sends a request naming the project, and goes to the IDE that serves it', () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    registerRoots(wsA, ['/projA']);
    registerRoots(wsB, ['/projB']);

    void bridge.getClipboard({ workingDir: '/projB/src' }).catch(() => {});

    expect(wsA.send).not.toHaveBeenCalled();
    expect(wsB.send).toHaveBeenCalledTimes(1);
    const sent = sentMessage(wsB);
    expect(sent?.method).toBe(MessageType.GET_CLIPBOARD);
    expect(sent?.params).toEqual({ workingDir: '/projB/src' });
    expect(sent?.id).toBeTruthy();
  });
});

describe('JetBrainsBridge.setClipboard', () => {
  it('sends copied text to the IDE that serves the project', () => {
    const bridge = new JetBrainsBridge();
    const wsA = createMockWs();
    const wsB = createMockWs();
    bridge.addRpcClient(wsA as never);
    bridge.addRpcClient(wsB as never);
    registerRoots(wsA, ['/projA']);
    registerRoots(wsB, ['/projB']);

    void bridge.setClipboard({ text: 'copied from chat', workingDir: '/projB/src' }).catch(() => {});

    expect(wsA.send).not.toHaveBeenCalled();
    expect(wsB.send).toHaveBeenCalledTimes(1);
    const sent = sentMessage(wsB);
    expect(sent?.method).toBe(MessageType.SET_CLIPBOARD);
    expect(sent?.params).toEqual({ text: 'copied from chat', workingDir: '/projB/src' });
    expect(sent?.id).toBeTruthy();
  });
});

describe('parseClipboardResult', () => {
  it('reads the text and the image the IDE answered with', () => {
    expect(
      parseClipboardResult({ text: 'hello', image: { mimeType: 'image/png', base64: 'AAAA' } }),
    ).toEqual({ text: 'hello', image: { mimeType: 'image/png', base64: 'AAAA' }, files: [] });
  });

  it('counts a missing or empty field as "not on the clipboard"', () => {
    expect(parseClipboardResult({})).toEqual({ text: null, image: null, files: [] });
    expect(parseClipboardResult({ text: '', image: null })).toEqual({ text: null, image: null, files: [] });
  });

  it('drops an image that lacks a type or its bytes, so the webview never builds a broken attachment', () => {
    expect(parseClipboardResult({ image: { mimeType: 'image/png' } }).image).toBeNull();
    expect(parseClipboardResult({ image: { base64: 'AAAA' } }).image).toBeNull();
    expect(parseClipboardResult({ image: 'AAAA' }).image).toBeNull();
  });

  it('reads the files copied in a file manager, and drops malformed elements', () => {
    expect(
      parseClipboardResult({
        files: [{ path: 'C:\\a\\b.xlsx', type: 'file' }, { path: '/d', type: 'folder' }, { path: '' }, 'x', null],
      }).files,
    ).toEqual([
      { path: 'C:\\a\\b.xlsx', type: 'file' },
      { path: '/d', type: 'folder' },
    ]);
    expect(parseClipboardResult({ files: 'nope' }).files).toEqual([]);
  });

  it('ignores fields of the wrong type', () => {
    expect(parseClipboardResult({ text: 42, image: 7 })).toEqual({ text: null, image: null, files: [] });
  });
});

describe('JetBrainsBridge request deadlines', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** The JSON-RPC id the bridge put on its first outgoing request. */
  function sentId(ws: ReturnType<typeof createMockWs>): string {
    return (JSON.parse(ws.send.mock.calls[0][0] as string) as { id: string }).id;
  }

  it('lets a file chooser outlive the deadline the other methods live under', async () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);

    let settled = false;
    const pending = bridge.pickFiles({ mode: 'files', multiple: true });
    void pending.then(() => { settled = true; }, () => { settled = true; });

    // Six times the old deadline. Browsing for a file takes as long as it takes.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);

    // And the answer still lands when the person finally picks something. This
    // is the half that #481 lost: the chooser returned to nobody.
    ws.emitMessage({ jsonrpc: '2.0', id: sentId(ws), result: { paths: ['/tmp/a.txt'] } });
    await expect(pending).resolves.toEqual({ paths: ['/tmp/a.txt'] });
  });

  it('still times out a method that does not wait on a person', async () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);

    const pending = bridge.openFile('/tmp/a.txt');
    const rejects = expect(pending).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(10_000);
    await rejects;
  });

  it('gives up a waiting chooser when the IDE disconnects', async () => {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);

    const pending = bridge.pickFiles({ mode: 'files', multiple: true });
    const rejects = expect(pending).rejects.toThrow(/disconnected/);
    ws.emitClose();
    await rejects;
  });
});

describe('JetBrainsBridge.openFile — reports a file the IDE could not open (#567)', () => {
  function bridgeWithClient() {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    return { bridge, ws };
  }

  it('resolves when the IDE opened the file', async () => {
    const { bridge, ws } = bridgeWithClient();
    const opened = bridge.openFile('C:/x.png');
    ws.emitMessage({ jsonrpc: '2.0', id: 'rpc-1', result: { ok: true } });
    await expect(opened).resolves.toBeUndefined();
  });

  it('resolves for an IDE that predates the ok flag', async () => {
    const { bridge, ws } = bridgeWithClient();
    const opened = bridge.openFile('C:/x.png');
    ws.emitMessage({ jsonrpc: '2.0', id: 'rpc-1', result: {} });
    await expect(opened).resolves.toBeUndefined();
  });

  it('rejects when the IDE answers ok:false', async () => {
    const { bridge, ws } = bridgeWithClient();
    const opened = bridge.openFile('C:/x.png');
    ws.emitMessage({ jsonrpc: '2.0', id: 'rpc-1', result: { ok: false } });
    await expect(opened).rejects.toThrow('C:/x.png');
  });
});

describe('JetBrainsBridge — system app and file manager requests (#567)', () => {
  function bridgeWithClient() {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    return { bridge, ws };
  }

  it('sends OPEN_FILE_WITH_SYSTEM_APP with the path and resolves on ok', async () => {
    const { bridge, ws } = bridgeWithClient();
    const done = bridge.openFileWithSystemApp('C:/x.png');
    expect(sentMethod(ws)).toBe(MessageType.OPEN_FILE_WITH_SYSTEM_APP);
    expect(JSON.parse(ws.send.mock.calls[0][0]).params).toEqual({ path: 'C:/x.png' });
    ws.emitMessage({ jsonrpc: '2.0', id: 'rpc-1', result: { ok: true } });
    await expect(done).resolves.toBeUndefined();
  });

  it('rejects when the IDE could not hand the file to the system app', async () => {
    const { bridge, ws } = bridgeWithClient();
    const done = bridge.openFileWithSystemApp('C:/x.png');
    ws.emitMessage({ jsonrpc: '2.0', id: 'rpc-1', result: { ok: false } });
    await expect(done).rejects.toThrow('C:/x.png');
  });

  it('sends REVEAL_FILE with the path and rejects on ok:false', async () => {
    const { bridge, ws } = bridgeWithClient();
    const done = bridge.revealFile('C:/x.png');
    expect(sentMethod(ws)).toBe(MessageType.REVEAL_FILE);
    ws.emitMessage({ jsonrpc: '2.0', id: 'rpc-1', result: { ok: false } });
    await expect(done).rejects.toThrow('C:/x.png');
  });
});

// Newer IDEs open the Windows file window in a way that loses the extensions when several files
// are picked. The IDE answers that the window is not its to open, and this bridge opens it.
describe('JetBrainsBridge.pickFiles', () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

  const onPlatform = (platform: string) => Object.defineProperty(process, 'platform', { value: platform, configurable: true });

  afterEach(() => {
    if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
    vi.restoreAllMocks();
  });

  function ask(result: Record<string, unknown>) {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    const answer = bridge.pickFiles({ mode: 'files', multiple: true });
    const sent = JSON.parse(ws.send.mock.calls[0][0] as string) as { id: string; params: Record<string, unknown> };
    ws.emitMessage({ jsonrpc: '2.0', id: sent.id, result });
    return { answer, params: sent.params };
  }

  it('tells the IDE whether a system window can be opened here', async () => {
    onPlatform('darwin');
    const onMac = ask({ paths: [] });
    await onMac.answer;
    expect(onMac.params.systemDialogAvailable).toBe(true);

    onPlatform('win32');
    vi.spyOn(winJob, 'isPowerShellUsable').mockReturnValue(true);
    const windows = ask({ paths: [] });
    await windows.answer;
    expect(windows.params).toMatchObject({ mode: 'files', multiple: true, systemDialogAvailable: true });

    vi.spyOn(winJob, 'isPowerShellUsable').mockReturnValue(false);
    const withoutPowerShell = ask({ paths: [] });
    await withoutPowerShell.answer;
    expect(withoutPowerShell.params.systemDialogAvailable).toBe(false);

    onPlatform('linux');
    const linux = ask({ paths: [] });
    await linux.answer;
    expect(linux.params.systemDialogAvailable).toBe(true);
  });

  it('takes the paths the IDE picked', async () => {
    const open = vi.spyOn(systemFileDialog, 'pickWithSystemDialog');

    await expect(ask({ paths: ['/a', '/b'] }).answer).resolves.toEqual({ paths: ['/a', '/b'] });
    expect(open).not.toHaveBeenCalled();
  });

  it('opens the system window when the IDE leaves it to this bridge', async () => {
    onPlatform('win32');
    vi.spyOn(winJob, 'isPowerShellUsable').mockReturnValue(true);
    const open = vi.spyOn(systemFileDialog, 'pickWithSystemDialog')
      .mockResolvedValue({ paths: ['C:\\work\\a.txt', '\\\\server\\share\\b.txt'] });

    // Written the way the IDE writes its own paths, whichever of the two opened the window.
    await expect(ask({ paths: [], useSystemDialog: true }).answer)
      .resolves.toEqual({ paths: ['C:/work/a.txt', '//server/share/b.txt'] });
    expect(open).toHaveBeenCalledWith('files', true);
  });

  it('falls back to the IDE window when the system window cannot be opened', async () => {
    onPlatform('win32');
    vi.spyOn(winJob, 'isPowerShellUsable').mockReturnValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(systemFileDialog, 'pickWithSystemDialog').mockRejectedValue(new Error('Add-Type is blocked'));
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    const answer = bridge.pickFiles({ mode: 'files', multiple: true });
    // Only the picks: a bridge also tells a new IDE client other things.
    const picks = () => ws.send.mock.calls
      .map(([raw]) => JSON.parse(raw as string) as { id: string; method: string; params: Record<string, unknown> })
      .filter((sent) => sent.method === MessageType.PICK_FILES);

    ws.emitMessage({ jsonrpc: '2.0', id: picks()[0].id, result: { paths: [], useSystemDialog: true } });
    await vi.waitFor(() => expect(picks()).toHaveLength(2));
    expect(picks()[1].params).toMatchObject({ mode: 'files', multiple: true, systemDialogAvailable: false });
    ws.emitMessage({ jsonrpc: '2.0', id: picks()[1].id, result: { paths: ['C:/work/a.txt'] } });

    await expect(answer).resolves.toEqual({ paths: ['C:/work/a.txt'] });
  });

  // A backslash is part of a name outside Windows.
  it('leaves the paths of other systems as they are', async () => {
    onPlatform('darwin');
    vi.spyOn(systemFileDialog, 'pickWithSystemDialog').mockResolvedValue({ paths: ['/work/a\\b.txt'] });

    await expect(ask({ paths: [], useSystemDialog: true }).answer).resolves.toEqual({ paths: ['/work/a\\b.txt'] });
  });
});

// The IDE's own save window is not the operating system's on Windows, so the IDE leaves it to
// this bridge, which also writes the file.
describe('JetBrainsBridge.saveFile', () => {
  afterEach(() => vi.restoreAllMocks());

  function start() {
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    const saves = () => ws.send.mock.calls
      .map(([raw]) => JSON.parse(raw as string) as { id: string; method: string; params: Record<string, unknown> })
      .filter((sent) => sent.method === MessageType.SAVE_FILE);
    const answer = bridge.saveFile({ suggestedName: 'a.txt', contents: 'hello' });
    const reply = (index: number, result: Record<string, unknown>) =>
      ws.emitMessage({ jsonrpc: '2.0', id: saves()[index].id, result });
    return { answer, saves, reply };
  }

  it('takes the path the IDE saved to', async () => {
    vi.spyOn(winJob, 'isPowerShellUsable').mockReturnValue(true);
    const { answer, saves, reply } = start();

    expect(saves()[0].params).toMatchObject({ suggestedName: 'a.txt', contents: 'hello', systemDialogAvailable: true });
    reply(0, { path: '/work/a.txt' });

    await expect(answer).resolves.toEqual({ path: '/work/a.txt' });
  });

  it('asks the system window and writes the file when the IDE leaves it to this bridge', async () => {
    const target = join(await mkdtemp(join(tmpdir(), 'ccg-save-')), 'a.txt');
    vi.spyOn(systemFileDialog, 'saveWithSystemDialog').mockResolvedValue(target);
    const { answer, reply } = start();

    reply(0, { useSystemDialog: true });

    // The IDE writes paths with forward slashes on Windows too, and this answer reads like its own.
    await expect(answer).resolves.toEqual({ path: target.replace(/\\/g, '/') });
    await expect(readFile(target, 'utf-8')).resolves.toBe('hello');
  });

  it('saves nothing when the person cancels', async () => {
    vi.spyOn(systemFileDialog, 'saveWithSystemDialog').mockResolvedValue(null);
    const { answer, saves, reply } = start();

    reply(0, { useSystemDialog: true });

    await expect(answer).resolves.toEqual({ path: null });
    expect(saves()).toHaveLength(1);
  });

  it('falls back to the IDE window when the system window cannot be opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(systemFileDialog, 'saveWithSystemDialog').mockRejectedValue(new Error('blocked'));
    const { answer, saves, reply } = start();

    reply(0, { useSystemDialog: true });
    await vi.waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1].params).toMatchObject({ systemDialogAvailable: false });
    reply(1, { path: '/work/a.txt' });

    await expect(answer).resolves.toEqual({ path: '/work/a.txt' });
  });
});
