import { useRef, useState } from 'react';
import Tippy from '@tippyjs/react/headless';
import { ArrowDownTrayIcon, DocumentDuplicateIcon, EllipsisHorizontalIcon } from '@heroicons/react/24/outline';
import { MenuPanel, MenuRow } from '@/components/PointMenu';
import { useEscapeLayer } from '@/hooks/useEscapeLayer';
import { useTranslation } from '@/i18n';
import { cn } from '@/utils/cn';
import { VisualFrame, type VisualFrameHandle } from './VisualFrame';
import { copyVisualPicture, downloadVisualHtml } from './visualActions';

interface Props {
  id: string;
  /** The call that drew it, when that is not `id` (the pane keeps a height of its own for the same visual). */
  toolUseId?: string;
  title: string;
  code: string;
  done: boolean;
  className?: string;
}

function VisualMenu({ onClose, onCopy, onDownload }: { onClose: () => void; onCopy: () => void; onDownload: () => void }) {
  const { t } = useTranslation('chatTools');
  // Escape closes the menu and goes no further: the composer reads Escape as "stop the response".
  useEscapeLayer(() => {
    onClose();
    return true;
  });
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <MenuPanel>
      <MenuRow icon={DocumentDuplicateIcon} onSelect={run(onCopy)}>{t('visual.copyImage')}</MenuRow>
      <MenuRow icon={ArrowDownTrayIcon} onSelect={run(onDownload)}>{t('visual.downloadHtml')}</MenuRow>
    </MenuPanel>
  );
}

/**
 * The box a visual is drawn in, with its menu in the corner. The menu's button shows while the pointer is on the
 * box (and always where there is no pointer to rest on it), and once the visual is whole.
 */
export function VisualCard({ id, toolUseId = id, title, code, done, className }: Props) {
  const { t } = useTranslation('chatTools');
  const frame = useRef<VisualFrameHandle>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      data-inline-visual-card
      className={cn(
        'group/visual relative rounded-xl border border-[color-mix(in_srgb,var(--tr-text)_10%,transparent)] p-3',
        className,
      )}
    >
      {/* The frame is named as Desktop names its own; the browser also shows this name when the pointer rests on it. */}
      <VisualFrame ref={frame} id={id} toolUseId={toolUseId} title={t('visual.title')} code={code} done={done} />
      {done && (
        <div
          className={cn(
            'absolute end-5 top-[22px] opacity-0 transition-opacity focus-within:opacity-100 group-hover/visual:opacity-100 [@media(hover:none)]:opacity-100',
            menuOpen && 'opacity-100',
          )}
        >
          <Tippy
            visible={menuOpen}
            interactive
            placement="bottom-end"
            offset={[0, 4]}
            appendTo={() => document.body}
            onClickOutside={() => setMenuOpen(false)}
            render={(attrs) =>
              menuOpen ? (
                <div {...attrs}>
                  <VisualMenu
                    onClose={() => setMenuOpen(false)}
                    onCopy={() => void copyVisualPicture(() => frame.current?.picture() ?? Promise.reject(new Error('no frame')))}
                    onDownload={() => void downloadVisualHtml(code, title)}
                  />
                </div>
              ) : null
            }
          >
            <button
              type="button"
              aria-label={t('visual.more')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={(event) => {
                event.stopPropagation();
                setMenuOpen((open) => !open);
              }}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-surface-raised text-text-primary hover:bg-surface-hover"
            >
              <EllipsisHorizontalIcon className="h-4 w-4" />
            </button>
          </Tippy>
        </div>
      )}
    </div>
  );
}
