import React, { useMemo, useState } from 'react';
import { LoadedMessageDto, getTextContent, isContentBlockArray } from '../../../types';
import type { ImageBlockDto, ToolResultBlockDto } from '../../../dto/message/ContentBlockDto';
import { ContentBlockType } from '../../../dto/message/ContentBlockDto';
import { ContextPills } from './components/ContextPills';
import { ImageAttachments } from './components/ImageAttachments';
import { SendActionMenu } from './components/SendActionMenu';
import { SendFoldToggle } from './components/SendFoldToggle';
import { parseUserContent, stripSystemReminders } from './utils/parseUserContent';
import { parseSessionBrief } from './utils/sessionBrief';
import { SessionBriefCard } from './components/SessionBriefCard';
import { commandSendText } from '../sendText';
import { UserMessageText } from './components/UserMessageText';
import { stripSessionMentionTags } from '../ChatInput/sessionMentionTag';
import { InterruptedMessageRenderer } from './InterruptedMessageRenderer';
import { PeerAgentMessageRenderer } from './PeerAgentMessageRenderer';
import { CrossSessionMessageRenderer, parseCrossSessionMessage } from './CrossSessionMessageRenderer';
import { SideSessionsEventRenderer, parseSideSessionsEvent } from './SideSessionsEventRenderer';
import { NotificationLine } from './NotificationMessageRenderer';
import { MessageBox } from './components/MessageBox';
import { ReplyQuotes } from './components/ReplyQuotes';
import { ExcerptCards } from './components/ExcerptCards';
import { IfVisible, hasVisibleGlyph } from './components/IfVisible';
import { toolResultText } from './ToolRenderers/common/toolStatus';
import { useCliConfig } from '@/contexts/CliConfigContext';
import { modelChangeTarget } from '@/types/models';
import { ModelInfo } from '@/types/slashCommand';
import { useTranslation } from '@/i18n';
import { useHideToolCalls } from './hideToolCalls';
import { MessageFooter } from './components/MessageFooter';
import { useSectionKey } from '../SectionFoldContext';
import { useSendActionsValue } from '../SendActionsContext';
import { useScrollFoldValue } from '../ScrollFoldContext';
import { useLastEntryUuid } from '../LastEntryContext';

interface UserMessageRendererProps {
  message: LoadedMessageDto;
}

const INTERRUPTED_TEXT = '[Request interrupted by user]';
const INTERRUPTED_FOR_TOOL_USE_TEXT = '[Request interrupted by user for tool use]';

export const UserMessageRenderer: React.FC<UserMessageRendererProps> = ({ message }) => {
  const { controlResponse } = useCliConfig();
  const { t } = useTranslation('chatTools');
  const sectionKey = useSectionKey();
  const sendActions = useSendActionsValue();
  const hideToolCalls = useHideToolCalls();
  const parsedContent = parseUserContent(getTextContent(message));
  const folded = useScrollFoldValue() !== null;
  // Held here rather than inside `MessageBox`, because the footer below the
  // bubble changes with it too.
  const [expanded, setExpanded] = useState(false);
  const isLastEntry = useLastEntryUuid() === message.uuid;

  // A peer Claude session's report, injected mid-turn — not something the
  // user typed. Route it before any of the plain-text paths below, which
  // would otherwise show its raw wrapped text verbatim (issue #383).
  if (message.origin?.kind === 'peer') {
    return <PeerAgentMessageRenderer message={message} />;
  }
  // The app's note about the sessions this one started: one folded line, not a bubble of its instructions.
  const sideSessionsEvent = parseSideSessionsEvent(getTextContent(message));
  if (sideSessionsEvent) return <SideSessionsEventRenderer event={sideSessionsEvent} />;

  // A message another session sent: one folded line naming the sender, as in Claude Desktop (#593).
  const crossSession = parseCrossSessionMessage(getTextContent(message));
  if (crossSession) {
    return (
      <CrossSessionMessageRenderer
        message={crossSession}
        renderBody={(body) => <UserMessageRenderer message={{ ...message, message: { ...message.message, content: body } as LoadedMessageDto['message'] }} />}
      />
    );
  }

  // The first message of a session another session started: a "Task" and a "Context" card, as in Claude
  // Desktop, instead of the one long bubble of its plain-text frame.
  const sessionBrief = parseSessionBrief(stripSystemReminders(getTextContent(message)).trimStart());
  if (sessionBrief) {
    return <SessionBriefCard brief={sessionBrief} />;
  }

  const imageBlocks = useMemo(() => {
    const content = message.message?.content;
    if (!isContentBlockArray(content)) return [];
    return content.filter((b): b is ImageBlockDto => b.type === ContentBlockType.Image);
  }, [message.message?.content]);

  // Labels this entry in the hidden-bubble trail `IfVisible` keeps. A
  // tool_result that reaches this renderer at all is one `mergeToolResults`
  // could not fold into its tool card, so its tool_use_id is the thread back to
  // what went missing — the identifier worth carrying when the bubble is
  // dropped. Entries of other kinds have no such handle and are counted anonymously.
  const debugId = useMemo(() => {
    const content = message.message?.content;
    if (!isContentBlockArray(content)) return undefined;
    const block = content.find(b => b.type === ContentBlockType.ToolResult);
    return block ? (block as ToolResultBlockDto).tool_use_id : undefined;
  }, [message.message?.content]);

  const allContexts = [
    ...(parsedContent.contexts || []),
    ...(message.context || []),
  ];

  // Route interrupted messages to dedicated renderer
  if (parsedContent.text.trim() === INTERRUPTED_TEXT) {
    return <InterruptedMessageRenderer message={message} />;
  }

  // Route tool use interrupted messages with custom label
  if (parsedContent.text.trim() === INTERRUPTED_FOR_TOOL_USE_TEXT) {
    return <InterruptedMessageRenderer message={message} label={t('interrupted.toolInterrupted')} />;
  }

  // Skip rendering for local-command-caveat without text or command name
  if (parsedContent.hasLocalCommandCaveat && !parsedContent.text && !parsedContent.commandName) {
    return null;
  }

  // A model change (we trigger it via set_model) surfaces as a `/model` command
  // output: live sends arrive as a local-command-stdout echo ("Set model to
  // <id>"); reloads replay the same change wrapped as a `/model` command entry.
  // Render BOTH as one centered notice with a friendly model label — never as a
  // left-side bubble and never split into two — so it reads identically live
  // and on reload.
  if (parsedContent.hasLocalCommandStdout || parsedContent.commandName === 'model') {
    const models: ModelInfo[] = controlResponse?.response?.response?.models ?? [];
    const target = modelChangeTarget(parsedContent.text, models);
    // Always render the echo at its correct chronological position, localized to
    // the current locale (the CLI echo itself is English). The matching ephemeral
    // local notification (added on model switch for instant feedback) hides
    // itself once this echo exists — see NotificationMessageRenderer — so they
    // converge to a single centered line at the right spot.
    if (target) {
      return <NotificationLine text={t('modelSwitch.setModelTo', { ns: 'chat', model: target.label })} />;
    }
    // A `/model` entry with no parseable model line carries no useful text —
    // drop the redundant bubble rather than show an empty notice.
    if (parsedContent.commandName === 'model') {
      return null;
    }
  }

  // Render command-name style messages.
  //
  // The leading `/` is decoration, so it cannot vouch for the entry: a name made
  // only of invisible characters would render as a lone slash in a box, which
  // `IfVisible` rightly counts as visible. Require the name itself to have a
  // glyph, and let a nameless entry fall through to the paths below.
  if (hasVisibleGlyph(parsedContent.commandName)) {
    return (
      <IfVisible extra={allContexts.length > 0 || imageBlocks.length > 0} debugId={debugId}>
        <div className="group py-2 px-4">
          <div className="flex items-start gap-2">
            {/* `relative` anchors the corner menu and the fold arrow to the bubble — see below. */}
            <div className="relative min-w-0">
              {/* Folds the reply below this send; see `SendFoldToggle`. */}
              <SendFoldToggle />
              <MessageBox expanded={expanded} onExpandedChange={setExpanded}>
                <div className="text-[var(--tr-text)] text-[1rem] leading-relaxed whitespace-pre-wrap break-words">
                  <span className="text-text-primary/50">{'/'}</span>{parsedContent.commandName}
                  {parsedContent.text && (
                    <span className="text-text-primary/50">{' '}{parsedContent.text}</span>
                  )}
                </div>
              </MessageBox>

              {/* The recorded command carries the same line as the plain text the screen showed live (#760). */}
              <MessageFooter
                copyText={commandSendText(parsedContent.commandName, parsedContent.text)}
                onFork={
                  sendActions && sectionKey !== null && sendActions.canFork(sectionKey)
                    ? () => sendActions.forkConversation(sectionKey)
                    : undefined
                }
                timestamp={message.timestamp}
                expanded={expanded}
                alwaysDisplay={isLastEntry}
              />
              {allContexts.length > 0 && <ContextPills context={allContexts} />}

              {/* A slash command heads a section like any other send. */}
              <SendActionMenu
                copyText={commandSendText(parsedContent.commandName, parsedContent.text)}
              />
            </div>
          </div>
        </div>
      </IfVisible>
    );
  }

  // Nothing to show — render nothing rather than an empty bordered box.
  //
  // `MessageBox` always draws its border and background, so an entry whose
  // displayable text is empty came out as a bare 18x9px pill (issue #232). The
  // CLI streams such entries routinely: a `<system-reminder>` that
  // `parseUserContent` strips down to nothing, an `<ide_opened_file>` lifted out
  // into a context pill, or an empty content array. Several in a row read as a
  // column of blank chips.
  //
  // A `tool_result` entry is kept for a different reason — `mergeToolResults`
  // folds it into the tool card above, and when that merge cannot happen (the
  // tool_use sits on a not-yet-loaded page) this entry is what keeps the tool's
  // output reachable. Hiding it would drop that output silently, which
  // `mergeToolResults` takes care to avoid. The mirror of the guard in
  // `AssistantMessageRenderer`.
  //
  // What matters is the OUTPUT, not the mere presence of a tool_result block.
  // `getTextContent` only collects text blocks, so it returns '' here; keeping
  // the entry on `hasToolResult` alone drew a bordered box around that empty
  // string — a bare 18x9px pill that showed nothing (issue #232, still present
  // in v0.26.4). So read the result's own text and render THAT; an entry with no
  // output protects nothing and is dropped like any other empty message.
  const unmergedToolResultText = toolResultText(message).trim();

  // Show the tool's output as plain preformatted text. This is the fallback path
  // for a result whose tool card is not on screen, so it deliberately stays
  // simple — the rich per-tool renderers need the tool_use that is missing here.
  if (!parsedContent.text.trim() && unmergedToolResultText) {
    // Hiding the tool cards and leaving this one would show the loudest output
    // of all: a whole `Bash` result as raw text, with no card left to say which
    // tool produced it.
    if (hideToolCalls) return null;
    return (
      <IfVisible extra={allContexts.length > 0} debugId={debugId}>
        <div className="group pt-2 pb-4 px-4 space-y-2.5">
          <div className="flex items-start gap-2">
            <div className="min-w-0">
              <MessageBox>
                <div className="text-[var(--tr-text)] text-[1rem] leading-[1.5] whitespace-pre-wrap break-words">
                  {unmergedToolResultText}
                </div>
              </MessageBox>
            </div>
          </div>
          {allContexts.length > 0 && <ContextPills context={allContexts} />}
        </div>
      </IfVisible>
    );
  }

  const hasBubble = parsedContent.text.trim() !== '' || parsedContent.replies.length > 0;
  const picturesNode = imageBlocks.length > 0 ? <ImageAttachments images={imageBlocks} entryUuid={message.uuid} /> : null;
  // What is left of the row with no bubble and no pictures (a context pill alone) is a footer over nothing.
  const showRow = hasBubble || imageBlocks.length > 0;

  return (
    <IfVisible extra={imageBlocks.length > 0 || allContexts.length > 0 || parsedContent.replies.length > 0 || parsedContent.excerpts.length > 0} debugId={debugId}>
      <div className={`group ${folded ? 'pt-2 pb-4' : 'py-2'} px-4 space-y-2.5`}>
        {parsedContent.excerpts.length > 0 && <ExcerptCards excerpts={parsedContent.excerpts} />}
        {showRow && (
        <div className="flex items-start">
          {/*
            `relative` so the menu can hang off the bubble's own top-right
            corner, and the fold arrow off its start edge. Both are positioned
            against THIS box, not the row: the row stretches the full width of
            the transcript, and anchoring there would park the button at the far
            right of the window instead of on the message (issue #356's
            screenshot has it sitting on the corner).
          */}
          <div className="relative min-w-0">
            {/* Folds the reply below this send; see `SendFoldToggle`. */}
            <SendFoldToggle />
            {/*
              A message of only pictures has no text to put in a bubble: Desktop draws none, and an empty one is a
              bare pill. The pictures take the bubble's place, so the footer and the menu stay under and beside
              them as they would under a bubble, instead of floating over them.
            */}
            {!hasBubble && picturesNode}
            {hasBubble && (
              <MessageBox expanded={expanded} onExpandedChange={setExpanded}>
                {parsedContent.replies.length > 0 && (
                  <ReplyQuotes replies={parsedContent.replies} followedByText={parsedContent.text !== ''} />
                )}
                <div className="text-[var(--tr-text)] text-[1rem] leading-[1.5] whitespace-pre-wrap break-words">
                  <UserMessageText text={parsedContent.text} />
                </div>
              </MessageBox>
            )}

            <MessageFooter
              copyText={hasBubble ? stripSessionMentionTags(parsedContent.text) : undefined}
              onFork={
                sendActions && sectionKey !== null && sendActions.canFork(sectionKey)
                  ? () => sendActions.forkConversation(sectionKey)
                  : undefined
              }
              timestamp={message.timestamp}
              expanded={expanded}
              alwaysDisplay={isLastEntry}
            />

            <SendActionMenu copyText={hasBubble ? stripSessionMentionTags(parsedContent.text) : undefined} />
          </div>
        </div>
        )}

        {hasBubble && picturesNode}

        {allContexts.length > 0 && <ContextPills context={allContexts} />}
      </div>
    </IfVisible>
  );
};
