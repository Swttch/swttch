import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon } from '@heroicons/react/20/solid';
import { useTranslation } from '@/i18n';
import { Tooltip } from '@/components/Tooltip';
import { permissionRuleText, type PermissionUpdate } from '@/shared';
import { customRuleSeed, isKeepableRuleContent, rulesText, type RuleChoice } from './ruleChoice';

/** What is open under the rule's name: nothing, the list of choices, or the field for a rule of one's own. */
export type RuleScopePanel = 'closed' | 'list' | 'custom';

interface Props {
  toolName: string;
  /** What the CLI suggested keeping. */
  suggested: PermissionUpdate[];
  /** The command being asked about. */
  command: unknown;
  choice: RuleChoice;
  panel: RuleScopePanel;
  onChoose: (choice: RuleChoice) => void;
  onPanel: (panel: RuleScopePanel) => void;
  /** The line's sentence around the rule's name, for the language and for how far the rule reaches. */
  before: string;
  after: string;
}

interface SentenceProps extends Props {
  /**
   * Open what the name opens under the sentence, in the flow of the line, in place of over what follows it: for the
   * classic prompt, whose rows scroll and would clip a box hung over them.
   */
  inline?: boolean;
}

interface LineProps extends Props {
  description: string;
  onAllow: () => void;
}

/** From this length a rule may not fit on the line, so its whole text is also shown on hover. */
const LONG_RULE = 40;

const CHOICE_CLASS =
  'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-start text-[0.9230rem] transition-colors hover:bg-text-primary/[0.14]';

/**
 * The sentence "Allow <rule> in this project" with the rule's name as a menu of its own (#777). Pressing the name only
 * picks how much to keep: none of the presses or keys in it reaches the line around it, which is what answers.
 */
export function RuleSentence(props: SentenceProps) {
  const { toolName, suggested, command, choice, panel, onChoose, onPanel, before, after, inline = false } = props;
  const { t } = useTranslation('chat');
  const [draft, setDraft] = useState('');
  // The field opens with the caret after the rule, where it is cut back or extended from.
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = panel === 'custom' ? fieldRef.current : null;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [panel]);
  // A long rule makes what opens tall: where it would leave the window below, it opens above the name instead.
  const panelRef = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState(false);
  useLayoutEffect(() => {
    if (panel === 'closed') {
      setAbove(false);
      return;
    }
    if (inline) {
      panelRef.current?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const box = panelRef.current?.getBoundingClientRect();
    if (box && box.bottom > window.innerHeight) setAbove(true);
  }, [panel, inline]);

  const allCommands = t('permissionBanner.card.ruleScope.all', { tool: toolName });
  const suggestedText = rulesText(suggested);
  const customText = choice.kind === 'custom' ? permissionRuleText({ toolName, ruleContent: choice.content }) : undefined;
  const chosen = choice.kind === 'all' ? allCommands : (customText ?? suggestedText);

  const pick = (next: RuleChoice) => {
    onChoose(next);
    onPanel('closed');
  };
  const openCustom = () => {
    setDraft(choice.kind === 'custom' ? choice.content : customRuleSeed(suggested, command));
    onPanel('custom');
  };
  const applyCustom = () => {
    if (isKeepableRuleContent(draft)) pick({ kind: 'custom', content: draft.trim() });
  };
  const example = `${(typeof command === 'string' && command.trim().split(/\s+/)[0]) || 'npm run'} *`;

  const opened = panel !== 'closed' && (
    // Inside the card's menu in the page as well as on screen, so a press here is not a press outside it.
    <div
      ref={panelRef}
      data-testid="permission-rule-panel"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onPanel('closed');
      }}
      onKeyUp={(event) => event.stopPropagation()}
      className={`cursor-default whitespace-normal rounded-lg border border-text-primary/10 bg-surface-hover p-1 text-start font-normal text-text-primary ${
        inline
          ? 'mt-1.5 block w-full'
          : `absolute end-0 z-10 w-max min-w-[min(14rem,100%)] max-w-full shadow-[0_4px_16px_rgba(0,0,0,0.45)] ${above ? 'bottom-full mb-1' : 'top-full mt-1'}`
      }`}
    >
      {/* The way back to the line, at the top of both the list and the field. */}
      <button
        type="button"
        data-testid="permission-rule-close"
        onClick={() => onPanel('closed')}
        className="mb-0.5 flex w-fit items-center gap-1 rounded px-1.5 py-0.5 text-[0.8125rem] text-text-secondary transition-colors hover:bg-text-primary/[0.14] hover:text-text-primary"
      >
        <ArrowLeftIcon className="h-3.5 w-3.5 shrink-0 rtl:rotate-180" />
        <span>{t('inputBanner.close')}</span>
      </button>
      {panel === 'list' ? (
        <div role="menu">
          {[
            { key: 'suggested', label: suggestedText, onPick: () => pick({ kind: 'suggested' }) },
            { key: 'all', label: allCommands, onPick: () => pick({ kind: 'all' }) },
            { key: 'custom', label: t('permissionBanner.card.ruleScope.custom'), onPick: openCustom },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitemradio"
              aria-checked={choice.kind === item.key}
              data-testid={`permission-rule-${item.key}`}
              onClick={item.onPick}
              className={CHOICE_CLASS}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
              <CheckIcon className={`h-4 w-4 shrink-0 ${choice.kind === item.key ? '' : 'invisible'}`} />
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 p-1.5">
          {/* The whole rule on screen while it is written, wrapped as far as it needs. */}
          <div className="flex w-[28rem] max-w-full items-start gap-1 font-mono text-[0.85rem]">
            <span className="py-1">{toolName}(</span>
            <textarea
              ref={fieldRef}
              dir="ltr"
              data-testid="permission-rule-input"
              aria-label={t('permissionBanner.card.ruleScope.custom')}
              value={draft}
              rows={Math.min(Math.max(Math.ceil(draft.length / 32), 1), 6)}
              onChange={(event) => setDraft(event.target.value.replace(/\n/g, ' '))}
              onKeyDown={(event) => {
                event.stopPropagation();
                // An Enter that ends the composing of a character is not an answer yet.
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyCustom();
                } else if (event.key === 'Escape') {
                  // Closes the field only: the card's Escape would deny the request.
                  event.preventDefault();
                  onPanel('closed');
                }
              }}
              className="min-w-0 flex-1 resize-none [overflow-wrap:anywhere] rounded border border-border-default bg-surface-base px-1.5 py-1 text-text-primary outline-none focus:border-text-primary/40"
            />
            <span className="py-1">)</span>
            <button
              type="button"
              data-testid="permission-rule-apply"
              disabled={!isKeepableRuleContent(draft)}
              onClick={applyCustom}
              className="ms-1 shrink-0 rounded-md bg-text-primary/[0.12] px-2 py-1 font-sans transition-colors hover:bg-text-primary/[0.2] disabled:opacity-40"
            >
              {t('permissionBanner.card.ruleScope.apply')}
            </button>
          </div>
          <span className="text-[0.85rem] text-text-secondary">
            {t('permissionBanner.card.ruleScope.customHint', { example })}
          </span>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* One line, as wide as the menu: the rule's name takes what the words around it leave. */}
      <span className="relative flex w-full min-w-0 items-center whitespace-pre text-[1rem]">
        <span className="shrink-0">{before}</span>
        <span className="flex min-w-0">
          {/* The line stays one line: a long rule is cut short in its box, and read in full on hover or opened. */}
          <Tooltip content={chosen.length > LONG_RULE ? chosen : undefined} desktop="large" maxWidth="min(32rem, calc(100vw - 1rem))">
          <button
            type="button"
            data-testid="permission-rule-chip"
            aria-haspopup="menu"
            aria-expanded={panel !== 'closed'}
            aria-label={`${t('permissionBanner.card.ruleScope.change')}: ${chosen}`}
            onKeyDown={(event) => {
              // Enter and Space press this box, not the line around it.
              if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              onPanel(panel === 'closed' ? 'list' : 'closed');
            }}
            className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-text-primary/20 bg-text-primary/[0.08] px-1.5 transition-colors hover:bg-text-primary/[0.2]"
          >
            <span className="min-w-0 truncate">{chosen}</span>
            <ChevronDownIcon className="h-4 w-4 shrink-0" />
          </button>
          </Tooltip>
        </span>
        <span className="shrink-0">{after}</span>
        {!inline && opened}
      </span>
      {inline && opened}
    </>
  );
}

/** The card menu's line: pressing it, anywhere but the rule's name, answers. */
export function RuleScopeLine(props: LineProps) {
  const { description, onAllow, ...sentence } = props;

  return (
    <div
      role="menuitem"
      tabIndex={0}
      data-testid="permission-menu-always"
      onClick={onAllow}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onAllow();
      }}
      className="flex w-full cursor-pointer flex-col items-start rounded-lg px-3 py-2 text-start font-normal transition-colors hover:bg-text-primary/[0.14]"
    >
      <RuleSentence {...sentence} />
      <span className="text-[0.9230rem] text-text-secondary">{description}</span>
    </div>
  );
}
