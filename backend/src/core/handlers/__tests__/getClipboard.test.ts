import { describe, it, expect, vi } from 'vitest';

import { getClipboardHandler } from '../getClipboard';
import type { ConnectionManager } from '../../../ws/connection-manager';
import type { Bridge } from '../../../bridge/bridge-interface';
import type { IPCMessage } from '../../types';
import { MessageType } from '../../../shared';

function createMockConnections() {
  return { sendTo: vi.fn() } as unknown as ConnectionManager & { sendTo: ReturnType<typeof vi.fn> };
}

function createMockBridge(getClipboard: ReturnType<typeof vi.fn>) {
  return { getClipboard } as unknown as Bridge & { getClipboard: ReturnType<typeof vi.fn> };
}

function message(payload: Record<string, unknown>): IPCMessage {
  return { type: MessageType.GET_CLIPBOARD, payload, requestId: 'req-9', timestamp: 0 };
}

describe('getClipboardHandler', () => {
  it('answers the request with the text the host read, on the ACK of that request', async () => {
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: 'copied elsewhere', image: null, files: [] }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ workingDir: '/proj' }), connections, bridge);

    expect(bridge.getClipboard).toHaveBeenCalledWith({ workingDir: '/proj' });
    expect(connections.sendTo).toHaveBeenCalledWith('conn-1', MessageType.ACK, {
      requestId: 'req-9',
      text: 'copied elsewhere',
      image: null,
    });
  });

  it('passes an image through untouched', async () => {
    const image = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: null, image, files: [] }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({}), connections, bridge);

    expect(connections.sendTo).toHaveBeenCalledWith('conn-1', MessageType.ACK, {
      requestId: 'req-9',
      text: null,
      image,
    });
  });

  it('sends files copied in a file manager the way a drop of them goes, and pastes nothing beside them', async () => {
    const files = [
      { path: 'C:\\Users\\a\\report.xlsx', type: 'file' },
      { path: 'C:\\Users\\a\\docs', type: 'folder' },
    ];
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: 'report.xlsx', image: null, files }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ workingDir: '/proj' }), connections, bridge);

    expect(connections.sendTo).toHaveBeenCalledWith('conn-1', MessageType.NATIVE_DROP_ENTRIES, { entries: files });
    expect(connections.sendTo).toHaveBeenCalledWith('conn-1', MessageType.ACK, {
      requestId: 'req-9',
      text: null,
      image: null,
      files: 2,
    });
  });

  it('answers a paste the page could not read with the clipboard picture, and hands no files to the chat', async () => {
    const files = [{ path: '/Users/a/Library/Containers/some.app/temp/shot.png', type: 'file' }];
    const image = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: null, image, files }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ workingDir: '/proj', unreadableFile: true }), connections, bridge);

    expect(connections.sendTo.mock.calls).toEqual([
      ['conn-1', MessageType.ACK, { requestId: 'req-9', text: null, image }],
    ]);
  });

  it('hands a file manager copy to the chat as files, never its icon as a picture', async () => {
    // What the macOS Finder puts on the clipboard: the file, its name as text (here with
    // the extension hidden and in decomposed form), and a generic document icon.
    const files = [{ path: '/Users/a/Desktop/스크린샷.png', type: 'file' }];
    const icon = { mimeType: 'image/png', base64: 'aWNvbg==' };
    const text = '스크린샷'.normalize('NFD');
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text, image: icon, files }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ unreadableFile: true }), connections, bridge);

    expect(connections.sendTo.mock.calls).toEqual([
      ['conn-1', MessageType.NATIVE_DROP_ENTRIES, { entries: files }],
      ['conn-1', MessageType.ACK, { requestId: 'req-9', text: null, image: null, files: 1 }],
    ]);
  });

  it('answers nothing when the paste holds neither a picture nor a file', async () => {
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: 'a caption', image: null, files: [] }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ unreadableFile: true }), connections, bridge);

    expect(connections.sendTo.mock.calls).toEqual([
      ['conn-1', MessageType.ACK, { requestId: 'req-9', text: null, image: null }],
    ]);
  });

  it('gives the picture when the clipboard holds no file at all', async () => {
    const image = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: 'a caption', image, files: [] }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ unreadableFile: true }), connections, bridge);

    expect(connections.sendTo.mock.calls).toEqual([
      ['conn-1', MessageType.ACK, { requestId: 'req-9', text: null, image }],
    ]);
  });

  it('answers a text-only request with the text alone, and hands no files to the chat', async () => {
    const files = [{ path: '/home/a/report.xlsx', type: 'file' }];
    const image = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: '/home/a/report.xlsx', image, files }));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ workingDir: '/proj', textOnly: true }), connections, bridge);

    expect(connections.sendTo.mock.calls).toEqual([
      ['conn-1', MessageType.ACK, { requestId: 'req-9', text: '/home/a/report.xlsx', image: null }],
    ]);
  });

  it('asks without a project when the webview names none, and when it names an empty one', async () => {
    const bridge = createMockBridge(vi.fn().mockResolvedValue({ text: null, image: null, files: [] }));

    await getClipboardHandler('conn-1', message({}), createMockConnections(), bridge);
    await getClipboardHandler('conn-1', message({ workingDir: '' }), createMockConnections(), bridge);

    expect(bridge.getClipboard).toHaveBeenNthCalledWith(1, { workingDir: undefined });
    expect(bridge.getClipboard).toHaveBeenNthCalledWith(2, { workingDir: undefined });
  });

  it('ends the webview paste with an error answer when the host cannot be asked, instead of leaving it waiting', async () => {
    const bridge = createMockBridge(vi.fn().mockRejectedValue(new Error('No IDE host connected')));
    const connections = createMockConnections();

    await getClipboardHandler('conn-1', message({ workingDir: '/proj' }), connections, bridge);

    expect(connections.sendTo).toHaveBeenCalledWith('conn-1', MessageType.ACK, {
      requestId: 'req-9',
      status: 'error',
      error: 'No IDE host connected',
    });
  });
});
