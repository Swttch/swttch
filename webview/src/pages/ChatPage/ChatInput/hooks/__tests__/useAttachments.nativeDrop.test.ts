import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { ImageAttachment, FileAttachment, FolderAttachment } from '@/types';

// In the IDE a dropped picture reaches the chat twice: the page gets the picture itself, and
// the IDE reports the path of the file. The picture must show once.

vi.mock('@/api/bridge/Bridge', () => ({
  getBridge: () => ({ request: vi.fn(), sendRaw: vi.fn() }),
}));

vi.mock('@/config/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/environment')>()),
  isJetBrains: () => true,
}));

// Imported AFTER vi.mock so the mocks are wired up first.
import { useAttachments } from '../useAttachments';

function imageFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
}

function dropOf(...files: File[]) {
  return { preventDefault: vi.fn(), dataTransfer: { files } } as unknown as React.DragEvent;
}

const kinds = (list: unknown[]) =>
  list.map((a) => (a instanceof ImageAttachment ? 'image' : a instanceof FolderAttachment ? 'folder' : a instanceof FileAttachment ? 'file' : '?'));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useAttachments: the paths the IDE reports for a drop', () => {
  it('leaves out the picture the drop already attached inline', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('photo.png')));
      await result.current.addNativeDropEntries([{ path: '/Users/a/Desktop/photo.png', type: 'file' }]);
    });

    expect(kinds(result.current.attachments)).toEqual(['image']);
  });

  it('waits for the inline attach to settle before deciding, however the two arrive', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      // The IDE's paths can arrive while the picture is still being read.
      const dropped = result.current.handleDrop(dropOf(imageFile('photo.png')));
      const reported = result.current.addNativeDropEntries([{ path: '/Users/a/Desktop/photo.png', type: 'file' }]);
      await Promise.all([dropped, reported]);
    });

    expect(kinds(result.current.attachments)).toEqual(['image']);
  });

  it('keeps the chip of a file that was not attached inline', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('photo.png')));
      await result.current.addNativeDropEntries([
        { path: '/Users/a/Desktop/photo.png', type: 'file' },
        { path: '/Users/a/Desktop/notes.txt', type: 'file' },
      ]);
    });

    expect(kinds(result.current.attachments)).toEqual(['image', 'file']);
  });

  it('always keeps a folder, whatever its name', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('photo.png')));
      await result.current.addNativeDropEntries([{ path: '/Users/a/photo.png', type: 'folder' }]);
    });

    expect(kinds(result.current.attachments)).toEqual(['image', 'folder']);
  });

  it('recognises the same name written decomposed, as macOS stores Hangul', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('스크린샷.png')));
      await result.current.addNativeDropEntries([
        { path: `/Users/a/Desktop/${'스크린샷.png'.normalize('NFD')}`, type: 'file' },
      ]);
    });

    expect(kinds(result.current.attachments)).toEqual(['image']);
  });

  it('keeps the chip when the picture could not be attached inline', async () => {
    const { result } = renderHook(() => useAttachments());
    // A picture over the size limit is turned away inline; its chip is then the only way in.
    const huge = imageFile('huge.png');
    Object.defineProperty(huge, 'size', { value: 50 * 1024 * 1024 });

    await act(async () => {
      await result.current.handleDrop(dropOf(huge));
      await result.current.addNativeDropEntries([{ path: '/Users/a/Desktop/huge.png', type: 'file' }]);
    });

    expect(kinds(result.current.attachments)).toEqual(['file']);
  });

  it('adds every reported path when no drop came before it, as for a paste handled by the IDE', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      await result.current.addNativeDropEntries([{ path: '/Users/a/Desktop/photo.png', type: 'file' }]);
    });

    expect(kinds(result.current.attachments)).toEqual(['file']);
  });

  it('stops matching once the drop is long past', async () => {
    const { result } = renderHook(() => useAttachments());

    await act(async () => {
      await result.current.handleDrop(dropOf(imageFile('photo.png')));
    });
    vi.setSystemTime(Date.now() + 10_000);
    await act(async () => {
      await result.current.addNativeDropEntries([{ path: '/Users/a/Desktop/photo.png', type: 'file' }]);
    });

    expect(kinds(result.current.attachments)).toEqual(['image', 'file']);
  });
});
