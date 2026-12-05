import { useState } from 'react';
import { ChevronDownIcon } from '@heroicons/react/20/solid';
import { useTranslation } from '@/i18n';
import type { LoadedMessageDto } from '../../../types';
import { formatTokensFor } from '@/utils/workflowFormat';
import { cliNoticeText, compactDividerFigure } from './compact';

/** The quiet grey of a summary line, as in the tool runs. */
const QUIET_TEXT = 'text-[var(--tr-muted)]';

/**
 * Where the conversation was compacted: one quiet line saying how many tokens that saved, or from how many. The desktop
 * app draws it between the replies it kept and the ones that follow, in place of the summary the model was handed.
 */
export function CompactDivider({ message }: { message: LoadedMessageDto }) {
  const { t, i18n } = useTranslation('chat');
  const figure = compactDividerFigure(message);
  return (
    <div className={`px-4 py-[0.425rem] text-sm leading-[var(--chat-line-height,1.6)] ${QUIET_TEXT}`} data-transcript-compact-divider>
      {figure
        ? t(`transcript.compact.${figure.kind}`, { tokens: formatTokensFor(i18n.language, figure.tokens) })
        : t('transcript.compact.title')}
    </div>
  );
}

/** A notice from the CLI or from one of the user's hooks: a line that opens to what it said. */
export function CliNotice({ message }: { message: LoadedMessageDto }) {
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  return (
    <div className="px-4 pb-[0.8rem] pt-[0.175rem]" data-transcript-notice>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-[0.225rem] py-[0.25rem] text-start text-sm leading-[var(--chat-line-height,1.6)] transition-colors hover:text-[var(--tr-hover)] ${QUIET_TEXT}`}
      >
        <span>{t('transcript.compact.notices', { count: 1 })}</span>
        <ChevronDownIcon className={`h-[0.9rem] w-[0.9rem] flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className={`whitespace-pre-wrap break-words ps-3 text-sm leading-[var(--chat-line-height,1.6)] ${QUIET_TEXT}`}>{cliNoticeText(message)}</div>}
    </div>
  );
}
