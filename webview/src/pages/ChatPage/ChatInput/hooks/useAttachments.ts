import React, { useState, useCallback, useMemo, useRef } from 'react';
import { Attachment, ImageAttachment, FileAttachment, FolderAttachment, PendingUpload, ATTACHMENT_LIMITS, ImageAttachSource } from '../../../../types';
import { useTranslation } from '@/i18n';
import { getBridge } from '@/api/bridge/Bridge';
import { MessageType } from '@/shared';
import { isJetBrains } from '@/config/environment';
import { basename } from '../basename';
import { HostClipboard, type HostClipboardResponse } from '../HostClipboard';
import { HOST_CLIPBOARD_TIMEOUT_MS } from '@/utils/hostPaste';
import {
  collectFolderContents,
  readDroppedEntries,
  readPickedFiles,
  totalBytesOf,
  uploadFile,
  uploadFolder,
  UploadCancelledError,
  type DroppedEntry,
} from './droppedFiles';

export function isInlineImageType(mimeType: string): boolean {
  return ATTACHMENT_LIMITS.ALLOWED_IMAGE_MIME_TYPES.includes(mimeType as (typeof ATTACHMENT_LIMITS.ALLOWED_IMAGE_MIME_TYPES)[number]);
}

/**
 * Whether a drop carried something whose chip needs a path from the IDE.
 *
 * In the IDE the page cannot learn a file's path, so every file and folder that is
 * not a picture the model reads inline becomes a chip only when the IDE hands its
 * path over. A drop that needed one and got none ends with no chip and no message,
 * which is what the caller listens for.
 */
export function dropNeedsIdePath(entries: DroppedEntry[]): boolean {
  return entries.some(({ file, isDirectory }) => isDirectory || !isInlineImageType(file.type));
}

/**
 * Tell the backend an image was attached, purely so telemetry can see it.
 *
 * The three attach paths all live in the webview, so before this the backend
 * never learned that attaching happened at all and the feature was invisible in
 * usage data. Fire-and-forget over `sendRaw` like PANEL_FOCUSED: nothing ACKs
 * it, and losing one ping matters far less than delaying the attachment.
 *
 * Sends the mime type and byte size but NEVER the file name, which routinely
 * carries personal information (paths, project names, screenshot titles).
 */
function reportImageAttached(source: ImageAttachSource, file: File): void {
  try {
    getBridge().sendRaw({
      type: MessageType.IMAGE_ATTACHED,
      payload: { source, mimeType: file.type, size: file.size },
      timestamp: Date.now(),
    });
  } catch {
    // Socket not open yet. The attachment itself already succeeded, so a lost
    // telemetry ping must never surface to the user.
  }
}

/**
 * What the IDE makes of a paste the page could not read: the picture the clipboard
 * carries, else the files, which the host has already sent to the chat the way a drop
 * of them goes. Nothing when it holds neither or cannot be asked.
 */
async function askHostAboutUnreadablePaste(workingDir: string | null | undefined): Promise<HostClipboard> {
  try {
    const response = await getBridge().request<HostClipboardResponse>(
      MessageType.GET_CLIPBOARD,
      { workingDir: workingDir ?? undefined, unreadableFile: true },
      { timeout: HOST_CLIPBOARD_TIMEOUT_MS },
    );
    return HostClipboard.from(response);
  } catch {
    return HostClipboard.NONE;
  }
}

/**
 * The attachments in the order `ids` names them.
 *
 * An id the list no longer holds is ignored, and an attachment `ids` does not name
 * (one that landed while a chip was being dragged) keeps its place after the named
 * ones, so a reorder can never lose an attachment.
 */
export function orderAttachmentsBy(attachments: Attachment[], ids: string[]): Attachment[] {
  const byId = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  const named = ids.flatMap((id) => {
    const attachment = byId.get(id);
    byId.delete(id);
    return attachment ? [attachment] : [];
  });
  return [...named, ...byId.values()];
}

/** A file or folder the IDE reports a drop carried, with the path it really has. */
export interface NativeDropEntry {
  path: string;
  type: 'file' | 'folder';
}

/**
 * How long after a drop the paths the IDE sends for it are matched against the pictures that
 * drop attached inline. The paths come within a fraction of a second.
 */
const NATIVE_DROP_MATCH_MS = 5_000;

/** The same name written two ways (macOS stores Hangul decomposed) is still the same name. */
const sameNameKey = (name: string): string => name.normalize('NFC');

export interface UseAttachmentsReturn {
  attachments: Attachment[];
  /** Files and folders still travelling to the backend; each becomes an attachment when it lands. */
  uploads: PendingUpload[];
  addImageAttachment: (file: File, source: ImageAttachSource) => Promise<void>;
  addFileAttachment: (absolutePath: string, fileName: string, size?: number) => void;
  addFolderAttachment: (absolutePath: string, folderName: string) => void;
  removeAttachment: (id: string) => void;
  /** Put the attachments in the order of `ids`, the way a drag of a chip decided it. */
  reorderAttachments: (ids: string[]) => void;
  /** Stop an upload in flight and drop its chip. */
  cancelUpload: (id: string) => void;
  clearAttachments: () => void;
  /** Put attachments back as they were (a message taken back from the line of unsent ones), ahead of any already there. */
  restoreAttachments: (restored: Attachment[]) => void;
  /** Put exactly these in the row, in place of whatever is there. */
  replaceAttachments: (next: Attachment[]) => void;
  error: string | null;
  isDragOver: boolean;
  setIsDragOver: (v: boolean) => void;
  handlePaste: (e: React.ClipboardEvent<HTMLElement>) => Promise<void>;
  handleDrop: (e: React.DragEvent) => Promise<void>;
  /** Attach what the browser's own picker handed over, on a device the backend's picker cannot show on. */
  attachPickedFiles: (files: File[]) => Promise<void>;
  /**
   * Turn the paths the IDE reports for a drop into chips, leaving out the pictures that
   * drop already attached inline: the page and the IDE both see a dropped picture, and it
   * must not appear twice.
   */
  addNativeDropEntries: (entries: NativeDropEntry[]) => Promise<void>;
}

export function useAttachments(options?: {
  /** Which IDE window to ask when a pasted picture has to be read off its clipboard. */
  workingDirectory?: string | null;
}): UseAttachmentsReturn {
  const workingDirectory = options?.workingDirectory;
  const { t } = useTranslation('chat');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const cancelledUploads = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  // The pictures the latest drop attached inline, by file name, to tell them from the paths the IDE reports.
  const lastInlineDrop = useRef<{ at: number; names: Promise<string[]> } | null>(null);

  /**
   * Attach one picture, leaving whatever message is on screen for the caller to decide.
   * Answers the attachment, or null when the picture was turned away.
   */
  const attachImage = useCallback(async (file: File, source: ImageAttachSource): Promise<ImageAttachment | null> => {
    // Validate MIME type
    if (!ATTACHMENT_LIMITS.ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ATTACHMENT_LIMITS.ALLOWED_IMAGE_MIME_TYPES)[number])) {
      setError(t('chatInput.attachments.errors.unsupportedType', { type: file.type || 'unknown' }));
      setTimeout(() => setError(null), 3000);
      return null;
    }

    // Validate file size
    if (file.size > ATTACHMENT_LIMITS.MAX_FILE_SIZE) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
      const maxMB = ATTACHMENT_LIMITS.MAX_FILE_SIZE / (1024 * 1024);
      setError(t('chatInput.attachments.errors.tooLarge', { size: sizeMB, max: maxMB }));
      setTimeout(() => setError(null), 3000);
      return null;
    }

    // Read file as base64
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        // Strip "data:image/png;base64," prefix
        const base64Data = dataUrl.split(',')[1];
        resolve(base64Data);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

    const attachment = new ImageAttachment({
      fileName: file.name || 'image.png',
      mimeType: file.type,
      base64,
      size: file.size,
    });

    setAttachments((prev) => [...prev, attachment]);

    // Only after the attachment actually lands: a rejected type or an oversize
    // file returned above, so those never count as an attach.
    reportImageAttached(source, file);
    return attachment;
  }, [t]);

  const addImageAttachment = useCallback(async (file: File, source: ImageAttachSource) => {
    // Clear previous error
    setError(null);
    await attachImage(file, source);
  }, [attachImage]);

  const addFileAttachment = useCallback((absolutePath: string, fileName: string, size?: number) => {
    const attachment = new FileAttachment({ fileName, absolutePath, size });
    setAttachments((prev) => {
      if (prev.some((att) => att instanceof FileAttachment && att.absolutePath === attachment.absolutePath)) {
        return prev;
      }
      return [...prev, attachment];
    });
  }, []);

  const addFolderAttachment = useCallback((absolutePath: string, folderName: string) => {
    const attachment = new FolderAttachment({ folderName, absolutePath });
    setAttachments((prev) => {
      if (prev.some((att) => att instanceof FolderAttachment && att.absolutePath === attachment.absolutePath)) {
        return prev;
      }
      return [...prev, attachment];
    });
  }, []);

  const reorderAttachments = useCallback((ids: string[]) => {
    setAttachments((prev) => orderAttachmentsBy(prev, ids));
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments([]);
    setError(null);
  }, []);

  const restoreAttachments = useCallback((restored: Attachment[]) => {
    setAttachments((prev) => [...restored.filter((back) => !prev.some((att) => att.id === back.id)), ...prev]);
  }, []);

  const replaceAttachments = useCallback((next: Attachment[]) => {
    setAttachments(next);
    setError(null);
  }, []);

  /**
   * Attach a picture that a drop or a paste carried as a file. `unreadable` is true when
   * the browser would not let the page read it.
   *
   * Holding the file does not mean it can be read: an app can put a path inside its
   * own folder on the clipboard, and the system then refuses the browser the read (#793).
   */
  const attachCarriedImage = useCallback(async (
    file: File,
    source: ImageAttachSource,
  ): Promise<{ attachment: ImageAttachment | null; unreadable: boolean }> => {
    try {
      return { attachment: await attachImage(file, source), unreadable: false };
    } catch (err) {
      // The error's name only: a message or a file name can carry personal paths.
      console.warn('[useAttachments] Could not read an image:', err instanceof Error ? err.name : typeof err);
      return { attachment: null, unreadable: true };
    }
  }, [attachImage]);

  /**
   * Finish a paste in which the page could not read a file. Whatever is on the clipboard
   * is never left unpasted: in the IDE the host answers with the picture the clipboard
   * carries, else with the files, which reach the chat as chips the way a drop of them
   * does (and then stand in place of the copies of the same paste that did attach).
   * Only where the host has nothing, or there is no host, is the user told.
   */
  const recoverUnreadablePaste = useCallback(async (source: ImageAttachSource, attachedIds: string[]) => {
    // A drop in the IDE reaches the chat a second way: the IDE reports the paths of what was
    // dropped, which become chips. The page has nothing to add, and no message to give.
    if (source === ImageAttachSource.Drop && isJetBrains()) return;
    if (source === ImageAttachSource.Paste && isJetBrains()) {
      const host = await askHostAboutUnreadablePaste(workingDirectory);
      const hostImage = host.toImageFile();
      if (hostImage) {
        await attachImage(hostImage, source);
        return;
      }
      if (host.fileCount > 0) {
        if (attachedIds.length > 0) setAttachments((prev) => prev.filter((a) => !attachedIds.includes(a.id)));
        return;
      }
    }
    setError(t('chatInput.attachments.errors.imageNotReadable'));
    setTimeout(() => setError(null), 3000);
  }, [attachImage, workingDirectory, t]);

  /**
   * Turn what a drop or a paste carried into attachments.
   *
   * Pictures the model can read inline stay inline, in every environment.
   * Everything else becomes a path chip, whatever its type. In the IDE the path
   * comes from the NATIVE_DROP_FLUSH RPC (Kotlin CefDragHandler → backend stash
   * → IPC), which gives canonical OS paths. Reading them off `dataTransfer`
   * there would duplicate: IDE project-tree drops put the user-project path in
   * text/plain *and* deliver a sandbox-mirror path via CefDragHandler — two
   * different strings for the same file, so the dedup guard can't collapse them.
   */
  const attachEntries = useCallback(async (entries: DroppedEntry[], source: ImageAttachSource): Promise<string[]> => {
    // A picked picture too big to go inline is uploaded like any other file: the picker has no size limit.
    const isInline = ({ file, isDirectory }: DroppedEntry) => !isDirectory && isInlineImageType(file.type)
      && !(source === ImageAttachSource.Button && file.size > ATTACHMENT_LIMITS.MAX_FILE_SIZE);

    // Every chip that will need an upload appears at once, so the person sees the
    // whole drop and not only the file being sent at the moment.
    const pending = new Map<DroppedEntry, PendingUpload>();
    if (!isJetBrains()) {
      for (const entry of entries.filter((e) => !isInline(e))) {
        pending.set(entry, new PendingUpload({
          label: entry.directory?.name ?? entry.file.name,
          isFolder: entry.isDirectory,
          totalBytes: entry.isDirectory ? 0 : entry.file.size,
        }));
      }
      if (pending.size > 0) setUploads((prev) => [...prev, ...pending.values()]);
    }

    const request = (type: string, payload: Record<string, unknown>) => getBridge().request(type, payload);

    // A new drop or paste starts clean. Cleared once for the whole batch, so a picture
    // that attaches does not wipe the message about the one before it.
    setError(null);

    const attachedIds: string[] = [];
    const inlineNames: string[] = [];
    let unreadable = false;

    for (const entry of entries) {
      if (isInline(entry)) {
        const result = await attachCarriedImage(entry.file, source);
        if (result.attachment) {
          attachedIds.push(result.attachment.id);
          inlineNames.push(entry.file.name);
        }
        if (result.unreadable) unreadable = true;
        continue;
      }
      const upload = pending.get(entry);
      if (!upload) continue; // the IDE supplies the path itself

      const control = {
        onProgress: (sentBytes: number, totalBytes: number) =>
          setUploads((prev) => prev.map((u) => (u.id === upload.id ? u.withProgress(sentBytes, totalBytes) : u))),
        isCancelled: () => cancelledUploads.current.has(upload.id),
      };

      // A browser never reveals a file's path, so the file is uploaded and the
      // chip points at the saved copy.
      try {
        if (control.isCancelled()) throw new UploadCancelledError();
        const contents = entry.contents ?? (entry.directory ? await collectFolderContents(entry.directory) : null);
        if (contents) {
          control.onProgress(0, totalBytesOf(contents.files));
          const savedPath = await uploadFolder(contents, request, control);
          addFolderAttachment(savedPath, upload.label);
        } else {
          const savedPath = await uploadFile(entry.file, request, control);
          addFileAttachment(savedPath, entry.file.name || basename(savedPath), entry.file.size);
        }
      } catch (err) {
        // Removing the chip is the person's own choice, not a failure to report.
        if (!(err instanceof UploadCancelledError)) {
          console.error('[useAttachments] File upload failed:', err);
          setError(t('chatInput.attachments.errors.uploadFailed', { name: upload.label }));
          setTimeout(() => setError(null), 3000);
        }
      } finally {
        cancelledUploads.current.delete(upload.id);
        setUploads((prev) => prev.filter((u) => u.id !== upload.id));
      }
    }

    if (unreadable) await recoverUnreadablePaste(source, attachedIds);
    return inlineNames;
  }, [attachCarriedImage, recoverUnreadablePaste, addFileAttachment, addFolderAttachment, t]);

  const cancelUpload = useCallback((id: string) => {
    cancelledUploads.current.add(id);
    setUploads((prev) => prev.filter((u) => u.id !== id));
  }, []);

  const handlePaste = useCallback(async (e: React.ClipboardEvent<HTMLElement>) => {
    if (!e.clipboardData) return;

    // Read before the first await: the browser empties the clipboard data once
    // this handler yields.
    const entries = readDroppedEntries(e.clipboardData);

    // Plain text carries no file at all and keeps the browser's own paste. A file
    // the IDE would not attach inline is also left alone there, since the IDE gets
    // its path some other way.
    const attachable = entries.some(({ file, isDirectory }) =>
      (!isDirectory && isInlineImageType(file.type)) || !isJetBrains());
    if (!attachable) return;

    e.preventDefault();
    await attachEntries(entries, ImageAttachSource.Paste);
  }, [attachEntries]);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);

    // Read before the first await: the browser empties the DataTransfer once
    // this handler yields.
    const names = attachEntries(readDroppedEntries(e.dataTransfer), ImageAttachSource.Drop);
    lastInlineDrop.current = { at: Date.now(), names };
    await names;
  }, [attachEntries, setIsDragOver]);

  const attachPickedFiles = useCallback(async (files: File[]) => {
    await attachEntries(readPickedFiles(files), ImageAttachSource.Button);
  }, [attachEntries]);

  const addNativeDropEntries = useCallback(async (entries: NativeDropEntry[]) => {
    const drop = lastInlineDrop.current;
    const inlineNames = drop && Date.now() - drop.at < NATIVE_DROP_MATCH_MS
      ? new Set((await drop.names.catch(() => [] as string[])).map(sameNameKey))
      : new Set<string>();
    for (const entry of entries) {
      if (!entry.path) continue;
      const name = basename(entry.path);
      if (entry.type === 'folder') {
        addFolderAttachment(entry.path, name);
      } else if (!inlineNames.has(sameNameKey(name))) {
        addFileAttachment(entry.path, name);
      }
    }
  }, [addFileAttachment, addFolderAttachment]);

  return useMemo(() => ({
    attachments,
    uploads,
    addImageAttachment,
    addFileAttachment,
    addFolderAttachment,
    removeAttachment,
    reorderAttachments,
    cancelUpload,
    clearAttachments,
    restoreAttachments,
    replaceAttachments,
    error,
    isDragOver,
    setIsDragOver,
    handlePaste,
    handleDrop,
    attachPickedFiles,
    addNativeDropEntries,
  }), [attachments, uploads, addImageAttachment, addFileAttachment, addFolderAttachment, removeAttachment, reorderAttachments, cancelUpload, clearAttachments, restoreAttachments, replaceAttachments, error, isDragOver, setIsDragOver, handlePaste, handleDrop, attachPickedFiles, addNativeDropEntries]);
}
