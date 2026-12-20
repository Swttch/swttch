import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MessageType } from '@/shared';
import { AttachMenu } from '../AttachMenu';

/**
 * The backend's file picker opens on the backend's computer, so on a phone over a tunnel nothing seemed to happen. On
 * another device the browser's own picker opens instead.
 */

const { send, isRemoteBrowser } = vi.hoisted(() => ({ send: vi.fn(), isRemoteBrowser: vi.fn() }));
vi.mock('@/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts/BridgeContext', () => ({ useBridgeContext: () => ({ send }) }));
vi.mock('@/config/environment', () => ({ isRemoteBrowser, isJetBrains: () => false }));
vi.mock('@/hooks/useOpenSessionInDesktop', () => ({
  useOpenSessionInDesktop: () => ({ canOpen: false, open: vi.fn(), dialog: null }),
}));

const FILES = 'chatInput.attachMenu.filesOrPhotos';
const FOLDER = 'chatInput.attachMenu.folder';

function setup() {
  const attachPickedFiles = vi.fn().mockResolvedValue(undefined);
  const addFileAttachment = vi.fn();
  render(
    <AttachMenu
      addFileAttachment={addFileAttachment}
      addFolderAttachment={vi.fn()}
      attachPickedFiles={attachPickedFiles}
      onSlashCommand={vi.fn()}
    />,
  );
  return { attachPickedFiles, addFileAttachment };
}

async function choose(label: string) {
  const user = userEvent.setup();
  await user.hover(screen.getByRole('button'));
  await user.click(await screen.findByRole('button', { name: label }));
}

let opened: HTMLElement[];

beforeEach(() => {
  vi.clearAllMocks();
  send.mockResolvedValue({ paths: ['/work/a.txt'] });
  opened = [];
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    opened.push(this);
  });
});
afterEach(() => vi.restoreAllMocks());

describe('AttachMenu on another device than the backend', () => {
  beforeEach(() => { isRemoteBrowser.mockReturnValue(true); });

  it.each([
    [FILES, 'attach-file-input'],
    [FOLDER, 'attach-folder-input'],
  ])('%s opens the browser\'s own picker and never asks the backend', async (label, input) => {
    setup();
    await choose(label);
    expect(opened).toEqual([screen.getByTestId(input)]);
    expect(send).not.toHaveBeenCalled();
  });

  it('opens the picker inside the palette\'s own event, while the tap still counts', () => {
    setup();
    act(() => { window.dispatchEvent(new CustomEvent('command-palette:attach-files')); });
    expect(opened).toEqual([screen.getByTestId('attach-file-input')]);
  });

  it('hands over what was picked', () => {
    const { attachPickedFiles } = setup();
    const photo = new File(['x'], 'IMG_1.jpeg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('attach-file-input'), { target: { files: [photo] } });
    expect(attachPickedFiles).toHaveBeenCalledWith([photo]);
  });

  it('marks only the folder input as one that picks folders', () => {
    setup();
    expect(screen.getByTestId('attach-folder-input').hasAttribute('webkitdirectory')).toBe(true);
    expect(screen.getByTestId('attach-file-input').hasAttribute('webkitdirectory')).toBe(false);
  });
});

describe('AttachMenu on the backend\'s own computer', () => {
  it('keeps the system picker, which gives the real path', async () => {
    isRemoteBrowser.mockReturnValue(false);
    const { addFileAttachment } = setup();
    await choose(FILES);
    expect(send).toHaveBeenCalledWith(MessageType.PICK_FILES, { mode: 'files', multiple: true }, { timeout: null });
    expect(addFileAttachment).toHaveBeenCalledWith('/work/a.txt', 'a.txt');
    expect(opened).toEqual([]);
  });
});
