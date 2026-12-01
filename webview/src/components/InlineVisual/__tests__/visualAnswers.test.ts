import { describe, expect, it, vi } from 'vitest';
import { FileAttachment, ImageAttachment } from '@/types/attachment';
import { attachmentsOf } from '../visualAnswers';

const upload = vi.hoisted(() => vi.fn(async (file: File) => `/saved/${file.name}`));
vi.mock('@/pages/ChatPage/ChatInput/hooks/droppedFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/ChatPage/ChatInput/hooks/droppedFiles')>()),
  uploadFile: upload,
}));

describe('attachmentsOf', () => {
  it('attaches nothing when no file was picked', async () => {
    expect(await attachmentsOf([])).toBeUndefined();
  });

  // As the message box's own "add files" does with what the IDE's file window gives it.
  it('attaches a file the host picked by its path, a picture too', async () => {
    upload.mockClear();
    const [picture] = (await attachmentsOf([{ name: 'photo.png', path: 'C:/a/photo.png' }]))!;
    expect(picture).toBeInstanceOf(FileAttachment);
    expect((picture as FileAttachment).absolutePath).toBe('C:/a/photo.png');
    expect((picture as FileAttachment).fileName).toBe('photo.png');
    expect(upload).not.toHaveBeenCalled();
  });

  it('puts a picture inline and anything else by the path the backend saved it at', async () => {
    const picture = new File(['ab'], 'shot.png', { type: 'image/png' });
    const document = new File(['cd'], 'ticket.pdf', { type: 'application/pdf' });
    const [first, second] = (await attachmentsOf([picture, document]))!;
    expect(first).toBeInstanceOf(ImageAttachment);
    expect((first as ImageAttachment).base64).toBe(btoa('ab'));
    expect(second).toBeInstanceOf(FileAttachment);
    expect((second as FileAttachment).absolutePath).toBe('/saved/ticket.pdf');
    expect(upload).toHaveBeenCalledTimes(1);
  });
});
