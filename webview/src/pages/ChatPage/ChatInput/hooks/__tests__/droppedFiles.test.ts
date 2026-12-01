import { describe, it, expect } from 'vitest';
import { MessageType } from '@/shared';
import {
  collectFolderContents,
  readDroppedEntries,
  uploadFile,
  uploadFolder,
  UploadCancelledError,
  UPLOAD_CHUNK_BYTES,
} from '../droppedFiles';

interface Sent {
  type: string;
  payload: Record<string, unknown>;
}

function decodeBase64(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** A backend that keeps what it was sent and answers like the real handler. */
function fakeBackend() {
  const sent: Sent[] = [];
  const request = async (type: string, payload: Record<string, unknown>) => {
    sent.push({ type, payload });
    return payload.last ? { path: `/saved/${payload.uploadId}/${payload.fileName}` } : {};
  };
  return { sent, request };
}

describe('uploadFile', () => {
  it('sends a small file as one last chunk and returns the saved path', async () => {
    const { sent, request } = fakeBackend();
    const path = await uploadFile(new File(['hello'], '화면 기록.mov'), request);

    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe(MessageType.UPLOAD_FILE_CHUNK);
    expect(sent[0].payload).toMatchObject({ fileName: '화면 기록.mov', offset: 0, last: true });
    expect(new TextDecoder().decode(decodeBase64(sent[0].payload.base64 as string))).toBe('hello');
    expect(path).toBe(`/saved/${sent[0].payload.uploadId}/화면 기록.mov`);
  });

  it('splits a larger file into ordered chunks that put the bytes back together', async () => {
    const { sent, request } = fakeBackend();
    const bytes = new Uint8Array(UPLOAD_CHUNK_BYTES * 2 + 10).map((_, i) => i % 251);
    await uploadFile(new File([bytes], 'big.bin'), request);

    expect(sent.map((s) => s.payload.offset)).toEqual([0, UPLOAD_CHUNK_BYTES, UPLOAD_CHUNK_BYTES * 2]);
    expect(sent.map((s) => s.payload.last)).toEqual([false, false, true]);
    expect(new Set(sent.map((s) => s.payload.uploadId)).size).toBe(1);
    const joined = sent.flatMap((s) => Array.from(decodeBase64(s.payload.base64 as string)));
    expect(joined).toEqual(Array.from(bytes));
  });

  it('sends an empty file as a single empty chunk', async () => {
    const { sent, request } = fakeBackend();
    await uploadFile(new File([], 'empty.txt'), request);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ offset: 0, base64: '', last: true });
  });

  it('stops at the first chunk the backend refuses', async () => {
    let calls = 0;
    const request = async () => {
      calls += 1;
      return { status: 'error', error: 'disk full' };
    };
    await expect(uploadFile(new File([new Uint8Array(UPLOAD_CHUNK_BYTES + 1)], 'a.bin'), request)).rejects.toThrow('disk full');
    expect(calls).toBe(1);
  });

  it('fails when the last chunk comes back without a saved path', async () => {
    await expect(uploadFile(new File(['x'], 'a.txt'), async () => ({}))).rejects.toThrow();
  });
});

describe('readDroppedEntries', () => {
  it('tells a dropped folder from a dropped file', () => {
    const file = new File(['x'], 'a.mov');
    const folder = new File([], 'some-folder');
    const listing = { isDirectory: true, name: 'some-folder' };
    const dataTransfer = {
      items: [
        { kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false }) },
        { kind: 'file', getAsFile: () => folder, webkitGetAsEntry: () => listing },
        { kind: 'string', getAsFile: () => null },
      ],
      files: [file, folder],
    } as unknown as DataTransfer;

    expect(readDroppedEntries(dataTransfer)).toEqual([
      { file, isDirectory: false, directory: null },
      { file: folder, isDirectory: true, directory: listing },
    ]);
  });

  it('falls back to the file list when the engine exposes no items', () => {
    const file = new File(['x'], 'a.mov');
    const dataTransfer = { items: [], files: [file] } as unknown as DataTransfer;
    expect(readDroppedEntries(dataTransfer)).toEqual([{ file, isDirectory: false, directory: null }]);
  });
});

/** A folder listing the way the browser hands it out: files and subfolders, read in batches. */
function fakeDirectory(name: string, children: Array<FileSystemEntry>, batchSize = 2): FileSystemDirectoryEntry {
  return {
    isDirectory: true,
    isFile: false,
    name,
    createReader: () => {
      let next = 0;
      return {
        readEntries: (ok: (batch: FileSystemEntry[]) => void) => {
          const batch = children.slice(next, next + batchSize);
          next += batchSize;
          ok(batch);
        },
      };
    },
  } as unknown as FileSystemDirectoryEntry;
}

function fakeFile(name: string, body = 'x'): FileSystemFileEntry {
  return {
    isDirectory: false,
    isFile: true,
    name,
    file: (ok: (file: File) => void) => ok(new File([body], name)),
  } as unknown as FileSystemFileEntry;
}

describe('collectFolderContents', () => {
  it('walks every level and keeps where each file sat below the folder', async () => {
    const folder = fakeDirectory('photos', [
      fakeFile('a.png'),
      fakeDirectory('2026', [fakeFile('b.png'), fakeDirectory('trip', [fakeFile('c.png')])]),
      fakeFile('d.png'),
    ]);

    const { files: found, emptyFolders } = await collectFolderContents(folder);

    expect(emptyFolders).toEqual([]);
    expect(found.map((f) => f.relativePath).sort()).toEqual([
      'photos/2026/b.png',
      'photos/2026/trip/c.png',
      'photos/a.png',
      'photos/d.png',
    ]);
  });

  it('keeps reading until the browser reports an empty batch, since it lists in pieces', async () => {
    const names = Array.from({ length: 7 }, (_, i) => `f${i}.txt`);
    const found = await collectFolderContents(fakeDirectory('many', names.map((n) => fakeFile(n)), 3));
    expect(found.files).toHaveLength(7);
  });

  it('names an empty folder, which has no file to stand for it', async () => {
    expect(await collectFolderContents(fakeDirectory('empty', []))).toEqual({ files: [], emptyFolders: ['empty'] });
  });

  it('names the empty folders below a folder, and not the ones that hold something', async () => {
    const folder = fakeDirectory('p', [
      fakeDirectory('full', [fakeFile('a.txt')]),
      fakeDirectory('outer', [fakeDirectory('none', [])]),
    ]);

    expect((await collectFolderContents(folder)).emptyFolders).toEqual(['p/outer/none']);
  });
});

describe('uploadFolder', () => {
  it('sends every file under one upload and returns the folder root the backend names', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const request = async (_type: string, payload: Record<string, unknown>) => {
      sent.push(payload);
      return payload.last ? { path: `/saved/${payload.relativePath}`, rootPath: '/saved/photos' } : {};
    };
    const files = [
      { file: new File(['1'], 'a.png'), relativePath: 'photos/a.png' },
      { file: new File(['2'], 'b.png'), relativePath: 'photos/2026/b.png' },
    ];

    const root = await uploadFolder({ files, emptyFolders: [] }, request);

    expect(root).toBe('/saved/photos');
    expect(sent.map((s) => s.relativePath)).toEqual(['photos/a.png', 'photos/2026/b.png']);
    expect(new Set(sent.map((s) => s.uploadId)).size).toBe(1);
  });

  it('sends an empty folder as a folder to make, and returns its saved path', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const request = async (_type: string, payload: Record<string, unknown>) => {
      sent.push(payload);
      return { path: '/saved/empty', rootPath: '/saved/empty' };
    };

    await expect(uploadFolder({ files: [], emptyFolders: ['empty'] }, request)).resolves.toBe('/saved/empty');

    expect(sent).toEqual([expect.objectContaining({ relativePath: 'empty', fileName: 'empty', directory: true, last: true })]);
  });

  it('refuses a listing with nothing in it, which would leave a chip pointing at nothing', async () => {
    await expect(uploadFolder({ files: [], emptyFolders: [] }, async () => ({}))).rejects.toThrow();
  });

  it('stops at the first file the backend refuses', async () => {
    let calls = 0;
    const request = async () => {
      calls += 1;
      return { status: 'error', error: 'disk full' };
    };
    const files = [
      { file: new File(['1'], 'a.png'), relativePath: 'p/a.png' },
      { file: new File(['2'], 'b.png'), relativePath: 'p/b.png' },
    ];
    await expect(uploadFolder({ files, emptyFolders: [] }, request)).rejects.toThrow('disk full');
    expect(calls).toBe(1);
  });
});

describe('upload progress and cancellation', () => {
  it('reports the bytes stored so far after every chunk', async () => {
    const { request } = fakeBackend();
    const progress: Array<[number, number]> = [];
    const size = UPLOAD_CHUNK_BYTES * 2 + 10;

    await uploadFile(new File([new Uint8Array(size)], 'big.bin'), request, {
      onProgress: (sent, total) => progress.push([sent, total]),
    });

    expect(progress).toEqual([
      [UPLOAD_CHUNK_BYTES, size],
      [UPLOAD_CHUNK_BYTES * 2, size],
      [size, size],
    ]);
  });

  it('counts a folder as one transfer, not file by file', async () => {
    const { request } = fakeBackend();
    const progress: Array<[number, number]> = [];
    const files = [
      { file: new File(['12345'], 'a.txt'), relativePath: 'p/a.txt' },
      { file: new File(['123'], 'b.txt'), relativePath: 'p/b.txt' },
    ];

    await uploadFolder({ files, emptyFolders: [] }, async (type, payload) => ({ ...(await request(type, payload)), rootPath: '/saved/p' }), {
      onProgress: (sent, total) => progress.push([sent, total]),
    });

    expect(progress).toEqual([[5, 8], [8, 8]]);
  });

  it('stops before the next chunk once the person has removed the chip', async () => {
    const { sent, request } = fakeBackend();
    let cancelled = false;

    await expect(
      uploadFile(new File([new Uint8Array(UPLOAD_CHUNK_BYTES * 3)], 'big.bin'), request, {
        onProgress: () => {
          cancelled = true;
        },
        isCancelled: () => cancelled,
      }),
    ).rejects.toBeInstanceOf(UploadCancelledError);

    expect(sent).toHaveLength(1);
  });

  it('sends nothing at all when it was cancelled before the first chunk', async () => {
    const { sent, request } = fakeBackend();
    await expect(uploadFile(new File(['x'], 'a.txt'), request, { isCancelled: () => true })).rejects.toBeInstanceOf(
      UploadCancelledError,
    );
    expect(sent).toHaveLength(0);
  });
});
