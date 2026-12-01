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
