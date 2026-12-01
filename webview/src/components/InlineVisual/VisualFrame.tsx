import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { i18n } from '@/i18n';
import { getAdapter } from '@/adapters';
import { getBridge } from '@/api/bridge/Bridge';
import { MessageType } from '@/shared';
import { useChatStreamContextOrNull } from '@/contexts/ChatStreamContext';
import { useSessionContextOrNull } from '@/contexts/SessionContext';
import { basename } from '@/pages/ChatPage/ChatInput/basename';
import type { Attachment } from '@/types/attachment';
import { useVisualTheme } from './useVisualTheme';
import { answeredSince, attachmentsOf, type PickedFile } from './visualAnswers';
import { VISUAL_FRAME_NAME, VISUAL_MESSAGE, keepsColours, visualShellDocument } from './visualDocument';

export interface VisualFrameHandle {
  /** The visual as it is now, drawn as a PNG data URL. Rejects when the frame cannot draw itself. */
  picture(): Promise<string>;
}

interface Props {
  /** Which visual this is, to give a frame mounted again the height it had. */
  id: string;
  /** The call that drew it. */
  toolUseId: string;
  title: string;
  code: string;
  /** All of the code is here: its scripts may run. */
  done: boolean;
}

const heights = new Map<string, number>();
const PICTURE_TIMEOUT_MS = 10_000;

/**
 * Whether the person just clicked or typed. A visual may speak for them (send a message, open a page), so it does
 * only as the answer to something they did, never by itself as it loads. A click inside the frame counts here too:
 * the browser passes it up to the page that holds the frame, and the frame's own code cannot fake it.
 */
function personJustActed(): boolean {
  return navigator.userActivation?.isActive ?? true;
}

/** A visual in its sandboxed frame, as tall as what it draws. */
export const VisualFrame = forwardRef<VisualFrameHandle, Props>(function VisualFrame({ id, toolUseId, title, code, done }, ref) {
  const theme = useVisualTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Built once: a document that changed would load the frame again and lose what the person did in it. The one
  // exception is below, for a visual that would otherwise keep the colours of the old theme.
  const shellFor = (next: typeof theme) => ({
    theme: next,
    document: visualShellDocument(next, title, getAdapter().hostCancelsFrameNavigation ? 'host' : 'policy'),
  });
  const [shell, setShell] = useState(() => shellFor(theme));
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(() => heights.get(id) ?? 0);
  const waiting = useRef<{ resolve: (url: string) => void; reject: (error: Error) => void } | null>(null);
  // The paths the person chose for this visual in the host's file window. The frame runs code Claude wrote, so a
  // path it names is attached only when it is one of these.
  const chosenPaths = useRef(new Set<string>());

  const stream = useChatStreamContextOrNull();
  const inputMode = useSessionContextOrNull()?.inputMode;
  // Read when a message comes, so the listener is not attached again for every word of a streaming reply.
  const chat = useRef({ stream, inputMode });
  chat.current = { stream, inputMode };

  const post = (message: Record<string, unknown>) => {
    frameRef.current?.contentWindow?.postMessage({ ...message, mark: VISUAL_MESSAGE }, '*');
  };

  // The window the message box's own "add files" opens.
  const pickForForm = async (field: number, multiple: boolean) => {
    try {
      const answer = (await getBridge().request(MessageType.PICK_FILES, { mode: 'files', multiple }, { timeout: null })) as
        | { paths?: string[]; error?: string }
        | null;
      if (answer?.error) toast.error(answer.error);
      const files: PickedFile[] = (answer?.paths ?? []).map((path) => ({ name: basename(path), path }));
      files.forEach((file) => chosenPaths.current.add(file.path));
      if (files.length > 0) post({ type: 'picked', field, files });
    } catch (error) {
      console.error('[InlineVisual] the file window could not be opened:', error);
      toast.error(i18n.t('chatTools:visual.attachFailed'));
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === null || event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.mark !== VISUAL_MESSAGE) return;
      switch (data.type) {
        case 'ready':
          setReady(true);
          break;
        case 'size':
          if (typeof data.height === 'number' && data.height >= 0) {
            heights.set(id, data.height);
            setHeight(data.height);
          }
          break;
        case 'prompt':
        case 'answers': {
          const { stream: now, inputMode: mode } = chat.current;
          const text = typeof data.text === 'string' ? data.text.trim() : '';
          if (!text || !now || mode === undefined || !personJustActed()) break;
          const files = (Array.isArray(data.files) ? data.files : []).flatMap((file): Array<File | PickedFile> => {
            if (file instanceof Blob) return [file as File];
            const path = (file as { path?: unknown } | null)?.path;
            return typeof path === 'string' && chosenPaths.current.has(path) ? [{ name: basename(path), path }] : [];
          });
          // While a reply is being written the message waits its turn, as one typed in the message box does.
          const deliver = (attachments?: Attachment[]) => {
            const current = chat.current.stream ?? now;
            if (current.isStreaming) current.queueMessage(text, attachments);
            else void current.sendMessage(text, mode, undefined, attachments);
          };
          if (files.length === 0) deliver();
          else {
            void attachmentsOf(files).then(deliver).catch((error) => {
              console.error('[InlineVisual] the files of a form could not be attached:', error);
              toast.error(i18n.t('chatTools:visual.attachFailed'));
            });
          }
          break;
        }
        case 'pickFiles':
          if (typeof data.field === 'number' && personJustActed()) void pickForForm(data.field, data.multiple === true);
          break;
        case 'link':
          if (typeof data.url === 'string' && /^https?:\/\//i.test(data.url) && personJustActed()) {
            void getAdapter().openUrl(data.url);
          }
          break;
        case 'picture':
          if (typeof data.dataUrl === 'string') waiting.current?.resolve(data.dataUrl);
          else waiting.current?.reject(new Error('the visual could not be drawn as a picture'));
          waiting.current = null;
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [id]);

  useEffect(() => {
    if (shell.theme !== theme && keepsColours(code)) {
      // A chart read its colours as it was drawn, so a new theme needs it drawn again.
      setReady(false);
      setShell(shellFor(theme));
    } else if (ready) {
      post({ type: 'theme', theme });
    }
  }, [ready, theme]);

  useEffect(() => {
    if (!ready) return;
    post({ type: 'code', code, done });
    // Asked once the visual is whole, and read from the chat as it is now: a form the person has already moved past
    // is not offered to them again.
    if (done && answeredSince(chat.current.stream?.messages, toolUseId)) post({ type: 'answered' });
  }, [ready, code, done, toolUseId]);

  useImperativeHandle(ref, () => ({
    picture: () =>
      new Promise<string>((resolve, reject) => {
        waiting.current = { resolve, reject };
        post({ type: 'snapshot' });
        setTimeout(() => reject(new Error('the visual did not answer')), PICTURE_TIMEOUT_MS);
      }),
  }), []);

  return (
    <iframe
      ref={frameRef}
      title={title}
      name={VISUAL_FRAME_NAME}
      data-inline-visual-frame
      sandbox="allow-scripts"
      srcDoc={shell.document}
      className="block w-full border-0"
      // The frame's colour scheme matches the chat's, or the browser paints an opaque sheet behind it.
      style={{ height, colorScheme: theme.dark ? 'dark' : 'light' }}
    />
  );
});
