import { useEffect, useState, useSyncExternalStore, type FC } from 'react';
import { ChevronDownIcon, ChevronRightIcon } from '@heroicons/react/20/solid';
import { Tooltip } from '@/components/Tooltip';
import { ExpandIcon, FoldIcon } from '@/components/FilePreviewPane/PaneIcons';
import { VisualCard } from '@/components/InlineVisual/VisualCard';
import { SHOW_WIDGET_TOOL, VISUAL_READ_ME_TOOL, visualInputOf } from '@/components/InlineVisual/visualTools';
import { useChatStreamContextOrNull } from '@/contexts/ChatStreamContext';
import { useTranslation } from '@/i18n';
import { filePreviewPaneStore } from '@/utils/filePreviewPaneStore';
import { cn } from '@/utils/cn';
import { useTranscriptViewMode } from '../../../transcriptViewMode';
import { RendererProps, ToolWrapper, toolResultRawText, toolStatus } from '../../common';

type VisualState = 'making' | 'made' | 'failed' | 'stopped';

function stateOf({ toolResult, message }: RendererProps, turnRunning: boolean): VisualState {
  // A call with no answer is still being made while its turn runs. The entry's own `isStreaming` goes false as
  // soon as the CLI sends the entry, which can be before the last of the code has arrived.
  switch (toolStatus(toolResult, (message?.isStreaming ?? false) || turnRunning)) {
    case 'progress':
      return 'making';
    case 'success':
      return 'made';
    case 'error':
      return 'failed';
    default:
      return 'stopped';
  }
}

const TITLE_KEY: Record<VisualState, string> = {
  making: 'visual.making',
  made: 'visual.made',
  failed: 'visual.failed',
  // A call that was stopped or declined says only what it is.
  stopped: 'visual.title',
};

/**
 * Says whether a turn is running. Mounted only beside a call with no answer yet, so an answered visual does not
 * listen to the chat stream, which changes with every word of a reply.
 */
function TurnWatcher({ onChange }: { onChange: (running: boolean) => void }) {
  const running = useChatStreamContextOrNull()?.isStreaming ?? false;
  useEffect(() => onChange(running), [running, onChange]);
  return null;
}

function useVisualState(props: RendererProps): { state: VisualState; watcher: JSX.Element | null } {
  const [turnRunning, setTurnRunning] = useState(false);
  const answered = props.toolResult !== undefined;
  return {
    state: stateOf(props, !answered && turnRunning),
    watcher: answered ? null : <TurnWatcher onChange={setTurnRunning} />,
  };
}

const headerButton =
  'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--tr-muted)] hover:bg-surface-hover hover:text-[var(--tr-text)]';

/** A visual in the chat, as Claude Desktop draws it: a line that says how far it is, and the visual under it. */
function VisualBlock(props: RendererProps) {
  const { toolUse, toolResult } = props;
  const { state, watcher } = useVisualState(props);
  const { t } = useTranslation('chatTools');
  const [folded, setFolded] = useState(false);
  const target = useSyncExternalStore(filePreviewPaneStore.subscribe, filePreviewPaneStore.get);
  const inPane = target?.visual?.id === toolUse.id;
  const { title, code } = visualInputOf(toolUse.input as Record<string, unknown> | undefined);
  // The code is whole once the call is answered: only then may its scripts run.
  const done = state === 'made';
  const label = t(TITLE_KEY[state]);

  return (
    <div data-inline-visual={state}>
      {watcher}
      <div className="flex items-center gap-1.5 text-[0.9375rem] leading-relaxed">
        <button
          type="button"
          className="cursor-pointer text-[var(--tr-muted)] hover:text-[var(--tr-text)]"
          aria-expanded={!folded}
          onClick={(event) => {
            event.stopPropagation();
            setFolded((value) => !value);
          }}
        >
          {label}
        </button>
        {/* No pane button while the visual is being made, as on Desktop. Its place is kept while it is not shown,
            so the arrow does not move. */}
        <span className={cn(folded || inPane || state !== 'made' ? 'invisible' : '')}>
          <Tooltip desktop content={t('visual.showInPane')} placement="top">
            <button
              type="button"
              className={headerButton}
              aria-label={t('visual.showInPane')}
              onClick={(event) => {
                event.stopPropagation();
                filePreviewPaneStore.openVisual({ id: toolUse.id, title, code });
              }}
            >
              <ExpandIcon className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </span>
        <button
          type="button"
          // Nothing to fold until the first of the code is here.
          className={cn(headerButton, code === '' && 'invisible')}
          aria-label={t(folded ? 'visual.unfold' : 'visual.fold')}
          aria-expanded={!folded}
          onClick={(event) => {
            event.stopPropagation();
            setFolded((value) => !value);
          }}
        >
          {folded ? <ChevronRightIcon className="h-4 w-4 rtl:-scale-x-100" /> : <ChevronDownIcon className="h-4 w-4" />}
        </button>
      </div>
      {state === 'failed' && !folded && (
        <div className="whitespace-pre-wrap pt-1 text-xs text-state-error">{toolResultRawText(toolResult)}</div>
      )}
      {!folded && state !== 'failed' && inPane && (
        <div className="flex items-center gap-3 pt-2 text-[0.875rem] text-[var(--tr-muted)]">
          <span>{t('visual.showingInPane')}</span>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1.5 text-[var(--tr-text)] hover:underline"
            onClick={(event) => {
              event.stopPropagation();
              filePreviewPaneStore.close();
            }}
          >
            <FoldIcon className="h-3.5 w-3.5" />
            {t('visual.showHere')}
          </button>
        </div>
      )}
      {/* A folded visual stays loaded, so what the person did in it is still there when it is opened again. */}
      {state !== 'failed' && !inPane && code !== '' && (
        <VisualCard id={toolUse.id} title={title} code={code} done={done} className={cn('mt-2', folded && 'hidden')} />
      )}
    </div>
  );
}

const ShowWidgetRenderer: FC<RendererProps> = (props) => {
  const classic = useTranscriptViewMode() === null;
  if (!classic) return <VisualBlock {...props} />;
  // The classic chat draws every call behind its bullet.
  return (
    <ToolWrapper message={props.message}>
      <VisualBlock {...props} />
    </ToolWrapper>
  );
};

/** The guidelines Claude reads before it draws: a line, never their text, which is written for Claude alone. */
const ReadVisualGuideRenderer: FC<RendererProps> = (props) => {
  const { t } = useTranslation('chatTools');
  const { state, watcher } = useVisualState(props);
  const key = state === 'making' ? 'visual.readingGuide' : state === 'failed' ? 'visual.readGuideFailed' : 'visual.readGuide';
  return (
    <ToolWrapper message={props.message}>
      {watcher}
      <div className="text-[0.9375rem] leading-relaxed text-[var(--tr-muted)]">{t(key)}</div>
    </ToolWrapper>
  );
};

export const VisualizeRenderers: Array<[string, FC<RendererProps>]> = [
  [SHOW_WIDGET_TOOL, ShowWidgetRenderer],
  [VISUAL_READ_ME_TOOL, ReadVisualGuideRenderer],
];
