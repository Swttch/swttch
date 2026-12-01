import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MessageType } from '@/shared';
import { ImageAttachment } from '@/types';

// A pasted picture the page is not allowed to read (#793): a copy made in an app
// that puts a path inside its own folder on the clipboard hands the page that file,
// and macOS may refuse the embedded browser the read.

const { requestMock, sendRawMock, jetBrains } = vi.hoisted(() => ({
  requestMock: vi.fn(),
  sendRawMock: vi.fn(),
  jetBrains: { value: true },
}));

vi.mock('@/api/bridge/Bridge', () => ({
  getBridge: () => ({ request: requestMock, sendRaw: sendRawMock }),
}));

vi.mock('@/config/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/environment')>()),
  isJetBrains: () => jetBrains.value,
}));

// Imported AFTER vi.mock so the mocks are wired up first.
import { useAttachments } from '../useAttachments';

const HOST_IMAGE = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };
const RealFileReader = globalThis.FileReader;

/** Reading a file named `locked*` fails the way a refused file does; any other file reads. */
class RefusingFileReader extends RealFileReader {
  readAsDataURL(blob: Blob): void {
    if (blob instanceof File && blob.name.startsWith('locked')) {
      Object.defineProperty(this, 'error', {
        configurable: true,
        value: new DOMException('The requested file could not be read', 'NotReadableError'),
      });
      queueMicrotask(() => this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>));
      return;
    }
    super.readAsDataURL(blob);
  }
}

function imageFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
}

function pasteOf(...files: File[]) {
  return {
    clipboardData: {
      items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
    },
    preventDefault: vi.fn(),
  } as unknown as React.ClipboardEvent<HTMLElement>;
}

function dropOf(...files: File[]) {
  return { preventDefault: vi.fn(), dataTransfer: { files } } as unknown as React.DragEvent;
}

function renderAttachments() {
  return renderHook(() => useAttachments({ workingDirectory: '/proj' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  jetBrains.value = true;
  requestMock.mockResolvedValue({ text: null, image: HOST_IMAGE });
  vi.stubGlobal('FileReader', RefusingFileReader);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useAttachments: a pasted image the page cannot read', () => {
  it('attaches the picture the IDE reads off the clipboard instead', async () => {
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png')));
    });

    expect(requestMock).toHaveBeenCalledWith(
      MessageType.GET_CLIPBOARD,
      { workingDir: '/proj', unreadableFile: true },
      expect.anything(),
    );
    expect(result.current.attachments).toHaveLength(1);
    expect((result.current.attachments[0] as ImageAttachment).base64).toBe(HOST_IMAGE.base64);
    expect(result.current.error).toBeNull();
  });

  it('leaves a paste of files to the chips the IDE sends, and says nothing', async () => {
    // The IDE answers with files: it has already handed them to the chat the way a drop of
    // them goes, so the paste is answered and nothing is shown as failed.
    requestMock.mockResolvedValue({ text: null, image: null, files: 1 });
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png')));
    });

    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).toBeNull();
  });

  it('says so when the IDE has no picture and no file either', async () => {
    requestMock.mockResolvedValue({ text: null, image: null });
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png')));
    });

    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).not.toBeNull();
  });

  it('says so when the IDE cannot be asked', async () => {
    requestMock.mockRejectedValue(new Error('timeout'));
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png')));
    });

    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).not.toBeNull();
  });

  it('says so in a plain browser, where there is no IDE to ask', async () => {
    jetBrains.value = false;
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png')));
    });

    expect(requestMock).not.toHaveBeenCalled();
    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).not.toBeNull();
  });

  it('lets the IDE hand over all the files of a paste where one could not be read', async () => {
    // The readable picture is first attached inline; the IDE's chips then stand for the
    // whole paste, so the inline copy is taken back rather than shown twice.
    requestMock.mockResolvedValue({ text: null, image: null, files: 2 });
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png'), imageFile('open.png')));
    });

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).toBeNull();
  });

  it('keeps what did attach when several files were pasted and the IDE has nothing', async () => {
    requestMock.mockResolvedValue({ text: null, image: null });
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('locked.png'), imageFile('open.png')));
    });

    expect(result.current.attachments.map((a) => (a as ImageAttachment).fileName)).toEqual(['open.png']);
    expect(result.current.error).not.toBeNull();
  });

  it('never reads the clipboard for a dropped file, and leaves the IDE to report its path', async () => {
    // In the IDE a drop also reaches the chat as the path the IDE reports, which becomes a
    // chip; the page has nothing to add and no message to give.
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('locked.png')));
    });

    expect(requestMock).not.toHaveBeenCalled();
    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).toBeNull();
  });

  it('says the drop could not be read in a plain browser, where no path is coming', async () => {
    jetBrains.value = false;
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('locked.png')));
    });

    expect(requestMock).not.toHaveBeenCalled();
    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.error).not.toBeNull();
  });

  it('leaves a picture the page can read alone', async () => {
    const { result } = renderAttachments();

    await act(async () => {
      await result.current.handlePaste(pasteOf(imageFile('open.png')));
    });

    expect(requestMock).not.toHaveBeenCalled();
    expect(result.current.attachments).toHaveLength(1);
  });
});
