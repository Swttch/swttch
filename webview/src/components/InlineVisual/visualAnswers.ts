import { getBridge } from '@/api/bridge/Bridge';
import { uploadFile } from '@/pages/ChatPage/ChatInput/hooks/droppedFiles';
import { isInlineImageType } from '@/pages/ChatPage/ChatInput/hooks/useAttachments';
import { isUserSend } from '@/pages/ChatPage/paging';
import type { LoadedMessageDto } from '@/types';
import { Attachment, FileAttachment, ImageAttachment } from '@/types/attachment';

/** Whether the person has sent a message since the call that drew a visual, which means its form is behind them. */
export function answeredSince(messages: LoadedMessageDto[] | undefined, toolUseId: string): boolean {
  const drawn = messages?.findIndex((message) => {
    const content = message.message?.content;
    return Array.isArray(content) && content.some((block) => (block as { id?: string }).id === toolUseId);
  }) ?? -1;
  return drawn >= 0 && messages!.slice(drawn + 1).some(isUserSend);
}

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'));
    reader.readAsDataURL(file);
  });
}

/** A file chosen in the host's own file window: only its path is known to the page. */
export interface PickedFile {
  name: string;
  path: string;
}

/**
 * The files picked in a form as a message's attachments, as the message box makes them: of a file the browser holds,
 * as of a dropped one (a picture the model can read goes inline, anything else is saved by the backend and attached
 * by its path); of a file from the host's window, as its own "add files" does, by its path.
 */
export async function attachmentsOf(files: Array<File | PickedFile>): Promise<Attachment[] | undefined> {
  if (files.length === 0) return undefined;
  const attachments: Attachment[] = [];
  for (const file of files) {
    if (!(file instanceof Blob)) {
      attachments.push(new FileAttachment({ fileName: file.name, absolutePath: file.path }));
    } else if (isInlineImageType(file.type)) {
      attachments.push(new ImageAttachment({ fileName: file.name, mimeType: file.type, base64: await base64Of(file), size: file.size }));
    } else {
      const path = await uploadFile(file, (type, payload) => getBridge().request(type, payload));
      attachments.push(new FileAttachment({ fileName: file.name, absolutePath: path, size: file.size }));
    }
  }
  return attachments;
}
