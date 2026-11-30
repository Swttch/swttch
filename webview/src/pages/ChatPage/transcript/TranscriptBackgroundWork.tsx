import { useEffect, useState } from 'react';
import { useTranslation } from '@/i18n';
import { useOptionalWorkflowState } from '@/contexts/WorkflowStateContext';
import { countBackgroundWork } from '@/utils/backgroundWork';

/** How long the desktop app keeps saying how many tasks finished once nothing runs any more. */
const FINISHED_MS = 1500;

/** The count that was last above zero, for a moment after it has dropped to zero; zero otherwise. */
function useJustFinished(running: number): number {
  const [last, setLast] = useState(running);
  if (running > 0 && last !== running) setLast(running);
  useEffect(() => {
    if (running > 0 || last === 0) return;
    const id = setTimeout(() => setLast(0), FINISHED_MS);
    return () => clearTimeout(id);
  }, [running, last]);
  return running > 0 ? 0 : last;
}

/**
 * The line under a chat whose turn is over while work still runs behind it ("2 subagents working"), as the desktop
 * app draws it: a click opens the background tasks, and a second one shuts them. It is how a reader sees that
 * something still works when no line of the chat says so, as after an agent is woken again (#782). While a turn runs
 * the desktop app says nothing of this kind, so the chat draws it only between turns.
 */
export function TranscriptBackgroundWork() {
  const { t, i18n } = useTranslation('chat');
  const workflow = useOptionalWorkflowState();
  const work = countBackgroundWork(workflow?.tasks ?? []);
  const running = work.subagents + work.others;
  const finished = useJustFinished(running);
  if (!workflow || (running === 0 && finished === 0)) return null;

  const parts = [
    work.subagents > 0 ? t('transcript.backgroundWork.subagents', { count: work.subagents }) : undefined,
    work.others > 0 ? t(`transcript.backgroundWork.${work.othersKind}`, { count: work.others }) : undefined,
  ].filter((part): part is string => part !== undefined);
  const words =
    running > 0
      ? new Intl.ListFormat(i18n.language, { type: 'unit', style: 'short' }).format(parts)
      : t('transcript.backgroundWork.finished', { count: finished });
  const open = workflow.panelOpen;

  return (
    // Measured against the desktop app: the words stand 36px (middle to middle) under the reply's own row of buttons,
    // closer than the room kept under the last turn would put them. The line is moved up without changing the flow,
    // and keeps the desktop app's 40px under its middle.
    <div className="relative -top-[0.6rem] px-4 pb-[1.2188rem]" data-transcript-background-work>
      <button
        type="button"
        aria-pressed={open}
        onClick={() => (open ? workflow.closePanel() : workflow.openPanel())}
        className={`-ms-[0.3376rem] max-w-full truncate rounded-[0.45rem] px-[0.3376rem] text-start text-[0.9375rem] leading-[1.35rem] transition-colors hover:text-[var(--tr-link)] ${open ? 'bg-[var(--tr-chip)] text-[var(--tr-link)]' : 'text-[var(--tr-muted)]'}`}
      >
        {words}
      </button>
    </div>
  );
}
