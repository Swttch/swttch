import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { MessageType } from '../../shared';
import { logDebug } from '../../logging/log-level';

/**
 * Answer a webview that pasted and needs the host's word on the clipboard (#278,
 * #752) with what the host can read from the system clipboard: text, an image, or
 * files for the chat input, text alone when the request says `textOnly`, and, when it
 * says `unreadableFile`, the picture or else the files of a paste the page could not read.
 *
 * The answer rides on the ACK, like pickFiles: the webview is waiting on that
 * one request and acts on `text` or `image` the moment they arrive.
 *
 * What the user copied is never logged here. A failure is logged with its
 * message only, and answers the webview with an error so its paste ends rather
 * than waiting for a clipboard that is not coming.
 */
export async function getClipboardHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  const workingDirValue = message.payload?.workingDir;
  const workingDir =
    typeof workingDirValue === 'string' && workingDirValue.length > 0 ? workingDirValue : undefined;

  // A plain text field (a search box, a settings field) can take only text, so files
  // on the clipboard must not be handed to the chat on its behalf (#752).
  const textOnly = message.payload?.textOnly === true;

  // The page was pasted a picture file it is not allowed to read (#793), as happens when
  // an app puts a path inside its own folder on the clipboard. The picture the clipboard
  // itself carries stands in for it. Failing that, the files go to the chat the way a drop
  // of them goes, so a paste never ends with nothing.
  const unreadableFile = message.payload?.unreadableFile === true;

  try {
    const { text, image, files } = await bridge.getClipboard({ workingDir });
    if (textOnly) {
      connections.sendTo(connectionId, MessageType.ACK, {
        requestId: message.requestId,
        text,
        image: null,
      });
      return;
    }
    if (unreadableFile) {
      // A file manager copy names its files in the clipboard's text, and the picture it
      // carries beside them is the file's icon, not what the file shows (the macOS Finder
      // puts a document icon there). Such a picture must not stand in for the file. An app
      // that copies a picture of its own along with a path puts no text beside it.
      // A picture also never stands in for several files.
      const pictureIsTheContent = files.length === 0 || (files.length === 1 && text === null);
      if (image && pictureIsTheContent) {
        connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, text: null, image });
        return;
      }
      if (files.length === 0) {
        connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, text: null, image: null });
        return;
      }
      // Files are left to the branch below, which hands them to the chat.
    }
    if (files.length > 0) {
      // Files copied in a file manager take the way a drop of them takes: the chat already
      // turns NATIVE_DROP_ENTRIES into chips, with the same paths a drop carries. What else
      // the clipboard holds (a file manager may add the names as text) is not pasted
      // beside them.
      connections.sendTo(connectionId, MessageType.NATIVE_DROP_ENTRIES, { entries: files });
      // The count lets the composer tell "files were handed over" from "nothing there".
      connections.sendTo(connectionId, MessageType.ACK, {
        requestId: message.requestId,
        text: null,
        image: null,
        files: files.length,
      });
      return;
    }
    connections.sendTo(connectionId, MessageType.ACK, {
      requestId: message.requestId,
      text,
      image,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : JSON.stringify(err);
    logDebug('[node-backend]', `bridge.getClipboard() failed: ${msg}`);
    connections.sendTo(connectionId, MessageType.ACK, {
      requestId: message.requestId,
      status: 'error',
      error: msg,
    });
  }
}
