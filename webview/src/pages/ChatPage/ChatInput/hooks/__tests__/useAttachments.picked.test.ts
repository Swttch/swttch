import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { ATTACHMENT_LIMITS, FileAttachment, FolderAttachment, ImageAttachment } from '@/types';

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock('@/api/bridge/Bridge', () => ({ getBridge: () => ({ request: requestMock, sendRaw: vi.fn() }) }));
vi.mock('@/config/environment', () => ({ isJetBrains: () => false }));

import { useAttachments } from '../useAttachments';

function picked(name: string, type: string, relativePath = ''): File {
  const file = new File(['data'], name, { type });
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

async function attach(...files: File[]) {
  const { result } = renderHook(() => useAttachments());
  await act(async () => { await result.current.attachPickedFiles(files); });
  expect(result.current.error).toBeNull();
  expect(result.current.uploads).toHaveLength(0);
  return result.current.attachments;
}

beforeEach(() => {
  vi.clearAllMocks();
  requestMock.mockImplementation(async (_type: string, payload: Record<string, unknown>) =>
    payload.last
      ? { path: `/saved/${payload.relativePath ?? payload.fileName}`, ...(payload.relativePath ? { rootPath: '/saved/trip' } : {}) }
      : {});
});

describe('useAttachments.attachPickedFiles', () => {
  it('attaches a photo inline and uploads any other file', async () => {
    const [photo, pdf] = await attach(picked('IMG_1.jpeg', 'image/jpeg'), picked('plan.pdf', 'application/pdf'));
    expect(photo).toBeInstanceOf(ImageAttachment);
    expect((pdf as FileAttachment).absolutePath).toBe('/saved/plan.pdf');
  });

  it('uploads a photo too big to go inline instead of refusing it', async () => {
    const photo = new File([new Uint8Array(ATTACHMENT_LIMITS.MAX_FILE_SIZE + 1)], 'big.jpeg', { type: 'image/jpeg' });
    const [chip] = await attach(photo);
    expect(chip).toBeInstanceOf(FileAttachment);
  });

  it('turns a picked folder into one folder chip, its files in their places', async () => {
    const attachments = await attach(
      picked('a.png', 'image/png', 'trip/a.png'),
      picked('b.txt', 'text/plain', 'trip/day1/b.txt'),
    );
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toBeInstanceOf(FolderAttachment);
    expect((attachments[0] as FolderAttachment).folderName).toBe('trip');
    expect(requestMock.mock.calls.map(([, payload]) => payload.relativePath)).toEqual(['trip/a.png', 'trip/day1/b.txt']);
  });
});
