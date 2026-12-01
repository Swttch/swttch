import toast from 'react-hot-toast';
import { getBridge } from '@/api/bridge/Bridge';
import { copyImage } from '@/components/ImageLightbox/imageActions';
import { i18n } from '@/i18n';
import { MessageType } from '@/shared';
import { standaloneVisualDocument } from './visualDocument';
import { readVisualTheme } from './visualTheme';

/** A file name for a visual: its title, without what a file system will not take. */
export function visualFileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 120);
  return `${base || 'visual'}.html`;
}

export async function copyVisualPicture(picture: () => Promise<string>): Promise<void> {
  try {
    await copyImage(await picture());
    toast.success(i18n.t('chatTools:visual.copied'));
  } catch (error) {
    console.error('[InlineVisual] copy as image failed:', error);
    toast.error(i18n.t('chatTools:visual.copyFailed'));
  }
}

function base64Of(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function downloadVisualHtml(code: string, title: string): Promise<void> {
  const name = visualFileName(title);
  const html = standaloneVisualDocument(code, title, readVisualTheme());
  // The host's own save dialog first: the IDE's embedded browser carries no download out of the page.
  try {
    const answer = (await getBridge().request(
      MessageType.SAVE_HTML,
      { suggestedName: name, base64: base64Of(html) },
      { timeout: null },
    )) as { path?: string | null; error?: string } | null;
    if (answer?.path) {
      toast.success(i18n.t('chatTools:visual.saved', { path: answer.path }));
      return;
    }
    if (answer && answer.path === null && !answer.error) return; // They cancelled the dialog.
  } catch {
    // The host could not ask; the browser's own download is next.
  }
  const objectUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked on a timer: revoking while the browser is still reading the blob cancels the save.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  toast.success(i18n.t('chatTools:visual.downloaded', { name }));
}
