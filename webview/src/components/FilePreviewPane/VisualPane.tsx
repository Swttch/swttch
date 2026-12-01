import { VisualCard } from '@/components/InlineVisual/VisualCard';
import { useTranslation } from '@/i18n';
import type { PaneVisual } from '@/utils/filePreviewPaneStore';
import { PaneShell } from './PaneShell';

/** A visual from the chat, shown beside it ("Show in another pane"), at the pane's width. */
export function VisualPane({ visual }: { visual: PaneVisual }) {
  const { t } = useTranslation('chatTools');
  const name = t('visual.title');
  return (
    <PaneShell label={name} header={<div className="truncate px-3 text-[0.8125rem]">{name}</div>}>
      <div className="absolute inset-0 overflow-auto p-3">
        <VisualCard key={visual.id} id={`pane-${visual.id}`} toolUseId={visual.id} title={visual.title} code={visual.code} done />
      </div>
    </PaneShell>
  );
}
