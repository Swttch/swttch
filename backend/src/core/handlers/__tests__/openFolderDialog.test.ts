import { describe, it, expect, vi } from 'vitest';
import { openFolderDialogHandler } from '../openFolderDialog';
import type { ConnectionManager } from '../../../ws/connection-manager';
import type { Bridge } from '../../../bridge/bridge-interface';
import type { IPCMessage } from '../../types';
import { MessageType } from '../../../shared';

const message = { type: MessageType.OPEN_FOLDER_DIALOG, payload: {}, timestamp: 0 } as IPCMessage;

async function open(pickFiles: Bridge['pickFiles']) {
  const sendTo = vi.fn();
  await openFolderDialogHandler('c1', message, { sendTo } as unknown as ConnectionManager, { pickFiles } as Bridge);
  return sendTo;
}

// The project folder is picked through the bridge, so it opens the same window as every other pick.
describe('openFolderDialogHandler', () => {
  it('asks the bridge for one folder and answers with it', async () => {
    const pickFiles = vi.fn().mockResolvedValue({ paths: ['/work/app'] });

    const sendTo = await open(pickFiles);

    expect(pickFiles).toHaveBeenCalledWith({ mode: 'folders', multiple: false });
    expect(sendTo).toHaveBeenCalledWith('c1', MessageType.FOLDER_SELECTED, { path: '/work/app' });
  });

  it('answers with no folder when the person cancels', async () => {
    const sendTo = await open(vi.fn().mockResolvedValue({ paths: [] }));

    expect(sendTo).toHaveBeenCalledWith('c1', MessageType.FOLDER_SELECTED, { path: null });
  });

  it('answers with no folder and the reason, the message the waiting screens listen for', async () => {
    const sendTo = await open(vi.fn().mockRejectedValue(new Error('Choosing a folder needs PowerShell.')));

    expect(sendTo).toHaveBeenCalledWith('c1', MessageType.FOLDER_SELECTED, {
      path: null,
      error: 'Choosing a folder needs PowerShell.',
    });
  });
});
