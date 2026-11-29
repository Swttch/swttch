import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
// The same arrow CollapseToggle draws when collapsed, so the two states of this
// header do not disagree about which way it points.
import { ChevronUpIcon } from '@heroicons/react/20/solid';
import { useParams } from 'react-router-dom';
import { useApi } from '@/contexts/ApiContext';
import { useTranslation } from '@/i18n';
import { useStaticDocumentTitle } from '@/hooks/useStaticDocumentTitle';
import { useHunkDecisions } from './useHunkDecisions';
import { changeBlocksOf } from './changeBlocks';
import { useEditedProposal } from './useEditedProposal';
import { SelectAllHunks } from './SelectAllHunks';
import { parseDiffFromFile } from '@pierre/diffs';
import type { DiffPreview } from '@/api/modules/ToolsApi';
import { DiffUnavailable } from './DiffUnavailable';
import { useCloseDiffWindow } from './useCloseDiffWindow';
import { useReviewBaseChanged } from './useReviewBaseChanged';
import { BaseChangedBanner } from './BaseChangedBanner';
import { CollapseToggle } from '../ChatPage/PromptPanelChrome/CollapseToggle';
import { useCollapsiblePanel } from '../ChatPage/PromptPanelChrome/useCollapsiblePanel';

/**
 * Loaded lazily because the renderer is large and most sessions never open this
 * page; paying for it up front would slow every chat down for a screen many
 * never see.
 */
const ReviewDiffSurface = lazy(() => import('../ChatPage/ReviewDiffSurface'));

interface Props {
  /**
   * The tool call to review. Read from the route when absent, which is the
   * ordinary case; passed in when the page is mounted as an overlay, where
   * there is no URL of its own.
   */
  toolUseId?: string;
  /** Dismiss an overlay. Absent when the page fills a window it can close. */
  onClose?: () => void;
  /**
   * Whether this page is drawn over a screen that is not its own.
   *
   * Decides one thing: whether the page may name the tab. See {@link diffTabTitle}
   * — an overlay must not, because the tab still belongs to the chat underneath.
   *
   * Separate from `onClose`, which both surfaces pass.
   */
  isOverlay?: boolean;
  /**
   * Told when the reviewer folds the diff away, or unfolds it again.
   *
   * A host that draws this page over another screen has to know: collapsed, the
   * page is a header and the rest of that screen is meant to be usable — read,
   * scrolled, clicked. The host is the only one that can stop covering it.
   * Absent for a page that fills a window of its own, where nothing is behind it.
   */
  onCollapsedChange?: (collapsed: boolean) => void;
}

/**
 * Review one proposed file edit, and answer the permission request behind it.
 *
 * A page of its own rather than a strip inside the chat: a diff needs room, and
 * inside the chat column it had none — it was capped at a fixed height, scrolled
 * inside that cap, and dropped to a single column below 720px. Here the window
 * is the size, so those compromises are gone.
 *
 * The same page serves every host. An IDE opens it in an editor tab, a browser
 * in a tab or an overlay; all three arrive with nothing but a tool-call id and
 * fetch the rest, so none of them needs a variant of this component.
 */
export function DiffPage(props: Props) {
  const params = useParams<{ tool_use_id?: string }>();
  const toolUseId = props.toolUseId ?? params.tool_use_id ?? '';
  const api = useApi();
  const { t } = useTranslation('chat');
  const closeWindow = useCloseDiffWindow();
  const close = props.onClose ?? closeWindow;
  const isOverlay = props.isOverlay ?? false;
  // Fold the diff away without answering, the way the approval and question
  // panels do — the request stays open, the screen behind it becomes readable.
  const { collapsed: wantsCollapse, toggle: toggleCollapsed } = useCollapsiblePanel();

  /*
   * Folding is an overlay's gesture only.
   *
   * The point of it is to uncover what the review is drawn over. A page filling
   * a window of its own — an editor tab, a browser tab — covers nothing, so
   * collapsing there just empties the window: a header on a blank screen, with
   * the diff it was showing gone and nothing revealed in its place.
   */
  const canCollapse = isOverlay;
  const collapsed = canCollapse && wantsCollapse;

  // "Becomes readable" is not this page's to deliver: whatever is behind it is
  // covered by the host, so the host is told and gets out of the way.
  const { onCollapsedChange } = props;
  useEffect(() => {
    onCollapsedChange?.(collapsed);
  }, [collapsed, onCollapsedChange]);

  const [preview, setPreview] = useState<DiffPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (!toolUseId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void api.tools
      .getDiffPreview(toolUseId)
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, toolUseId]);

  /*
   * The file under this review can move while it is being read (#359).
   *
   * Redrawing from the refreshed preview resets the reviewer's picks, and that
   * is deliberate: their decisions address line numbers on a base that just
   * changed, so carrying them over would point at moved lines — the same class
   * of mistake as the bug this guards against.
   */
  const baseChanged = useReviewBaseChanged(toolUseId, setPreview);

  /**
   * A short digest of the base, identifying WHICH content the review stands on.
   *
   * Used to remount the renderer when the review is rebuilt (see the key on
   * ReviewDiffSurface). Not a hash for any security purpose — it only has to
   * change when the text does, cheaply, on files that can run to thousands of
   * lines.
   */
  const baseKey = useMemo(() => {
    const text = preview?.oldContent ?? '';
    let h = 0;
    for (let i = 0; i < text.length; i++) {
      h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
    }
    return `${text.length}:${h}`;
  }, [preview?.oldContent]);

  const hunks = useMemo(() => preview?.hunks ?? [], [preview]);
  // The proposed side as the reviewer has it now, and which parts they typed
  // into. The diff is rendered from this, so an edit survives resolving a block
  // elsewhere in the file — rebuilding from the untouched proposal is what used
  // to drop every edit but the last.
  const edited = useEditedProposal(preview?.newContent ?? '', hunks);

  /*
   * The blocks the reviewer decides on, taken from what the RENDERER draws
   * rather than from the backend's hunks.
   *
   * The two disagree: `computeHunks` merges edits that sit within three lines
   * of each other, the renderer keeps them apart. Deciding by the backend's
   * units left visible changes with no controls at all — four blocks on screen,
   * two pairs of buttons.
   */
  const blocks = useMemo(() => {
    if (!preview) return [];
    const name = preview.filePath.split(/[\\/]/).pop() ?? preview.filePath;
    return changeBlocksOf(
      parseDiffFromFile(
        { name, contents: preview.oldContent },
        { name, contents: preview.newContent },
      ),
    );
  }, [preview]);

  const decisions = useHunkDecisions(blocks);

  /*
   * Reset puts one hunk back to untouched — both halves of that.
   *
   * The edit tracking is only half: dropping the "this hunk was typed into"
   * mark leaves an ANSWERED hunk answered, so on a hunk that was accepted and
   * never typed into (the ordinary case) Reset did nothing at all — the button
   * was there, the reviewer pressed it, and the hunk stayed decided.
   *
   * Reopening the question is the other half, and it is what separates Reset
   * from Back: Back keeps what was typed and only reopens, Reset discards the
   * edit as well. Both have to reopen, or neither undoes anything visible.
   */
  const resetHunk = useCallback(
    (index: number) => {
      edited.resetHunk(index);
      decisions.reset(index);
    },
    [edited, decisions],
  );

  /*
   * Whether the reviewer can pick parts of this change.
   *
   * They cannot when the change has no separable blocks — a whole-file rewrite
   * with nothing unchanged between edits. There is nothing to pick apart there,
   * and offering controls that decide nothing would be worse than none.
   */
  const canPickHunks = blocks.length > 0;

  /*
   * The regions to write.
   *
   * With no split to work from, the whole proposal is the only region we can
   * name — which is what this screen sent for every review before it could pick.
   */
  const acceptedRanges = useMemo(() => {
    if (!preview) return [];
    if (canPickHunks) return decisions.acceptedRanges;
    return [
      {
        oldStart: 0,
        oldEnd: lineCount(preview.oldContent),
        newStart: 0,
        newEnd: lineCount(preview.newContent),
      },
    ];
  }, [preview, canPickHunks, decisions.acceptedRanges]);

  const resolve = useCallback(
    async (keepEdits: boolean, allowAllEditsThisSession = false) => {
      if (!preview?.sessionId || !preview.controlRequestId) return;
      setResolving(true);
      try {
        await api.tools.resolveDiff({
          toolUseId,
          controlRequestId: preview.controlRequestId,
          sessionId: preview.sessionId,
          // What the reviewer kept. Empty is a refusal, which is exactly what
          // Reject means and also what unticking every hunk means.
          acceptedRanges: keepEdits ? acceptedRanges : [],
          // Reject discards any edit: refusing a change is not a way to write
          // a different one.
          editedContent: keepEdits && edited.isEdited ? edited.contents : undefined,
          // "Allow all edits": answers this request as Confirm does, and stops
          // the following ones being asked at all (#393). Offered here for the
          // same reason it is offered in the IDE's review — a reviewer looking
          // at a diff should not have to find the chat prompt to escape.
          allowAllEditsThisSession,
        });
        // Answered, so the window has done its job. In an IDE the backend closes
        // the tab; elsewhere this is what dismisses it.
        close();
      } finally {
        setResolving(false);
      }
    },
    [api, preview, toolUseId, close, acceptedRanges, edited.isEdited, edited.contents],
  );

  const fileName = useMemo(
    () => (preview ? (preview.filePath.split(/[\\/]/).pop() ?? preview.filePath) : ''),
    [preview],
  );

  /*
   * Name the window after the file being reviewed.
   *
   * One line covers both hosts: a browser tab reads document.title directly,
   * and the JetBrains editor tab derives its label from it too (see
   * useStaticDocumentTitle). Without this the tab wore the raw URL.
   *
   * The file name is not known at open time — the tab is addressed by tool call
   * and fetches the rest — so the label starts generic and narrows once the
   * change arrives, the way a chat tab does when its conversation is named.
   */
  useStaticDocumentTitle(diffTabTitle(fileName, isOverlay));

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <span className="text-text-tertiary text-sm">{t('reviewDiff.loading')}</span>
      </div>
    );
  }

  // Answered while we were fetching, opened twice, or reloaded long after the
  // fact. Either way there is no question left to put on screen.
  if (!preview) return <DiffUnavailable onClose={close} />;

  return (
    // Collapsed, the page is only as tall as its header, so a host that sizes
    // itself to this — the browser overlay — shrinks with it. Expanded it takes
    // the height it is given, whether that is a window or an overlay's ceiling.
    <div className={`flex w-full min-h-0 flex-col bg-bg-primary ${collapsed ? '' : 'h-full flex-1'}`}>
      {/*
        Collapsed, the whole bar expands the diff again — the chevron is a hint
        about what will happen, not the only thing that can be hit. A one-line
        strip is a small target to ask someone to aim at, and there is nothing
        else in the bar to hit by mistake once the controls are hidden.
      */}
      <header
        className={`flex shrink-0 items-center justify-between gap-4 border-b border-border-default px-4 ${
          collapsed ? 'cursor-pointer py-1.5 hover:bg-surface-hover' : 'py-3'
        }`}
        // Collapsed the bar IS the control, so it carries the role and the name
        // the chevron used to — otherwise the only way back would be a strip
        // with nothing announcing what it does, reachable by mouse alone.
        {...(collapsed
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-expanded': false,
              'aria-label': t('promptPanel.expand'),
              onClick: toggleCollapsed,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleCollapsed();
                }
              },
            }
          : {})}
      >
        <span className="flex min-w-0 items-center gap-1">
          {/* Collapsed the header owns the click, so the button would be a
              button inside a clickable bar — two hit targets doing one thing.
              Left as the arrow alone, which is what it was drawing anyway. */}
          {collapsed && (
            <ChevronUpIcon className="h-4 w-4 shrink-0 text-text-tertiary" aria-hidden />
          )}
          {/* Absent where folding does nothing: a control that cannot act is
              worse than none, and this one would look like the diff is about to
              go somewhere. */}
          {canCollapse && !collapsed && (
            <CollapseToggle collapsed={collapsed} onToggle={toggleCollapsed} />
          )}
          <span
            className="truncate text-sm font-medium text-text-primary"
            title={preview.filePath}
          >
            {`${DIFF_TITLE_PREFIX}: ${fileName}`}
          </span>
        </span>
        {/*
          Hidden while collapsed.

          Folded away, this bar sits directly above the approval prompt, which
          asks the same question with its own Yes/No. Two sets of controls for
          one decision, stacked, is a worse thing to look at than a strip that
          only says which file is waiting — and the diff is one click away.
        */}
        <div className={`flex shrink-0 items-center gap-2 ${collapsed ? 'hidden' : ''}`}>
          {/*
            A count of what is still open, not a control.

            Answering a hunk collapses it out of the diff, so the screen already
            says which ones are left; this only puts a number on it for a long
            file where the remaining ones are off-screen.
          */}
          {canPickHunks && (
            <>
              {/* Before the checkbox, so the checkbox keeps its place as the
                  count appears and disappears. */}
              {decisions.openCount > 0 && (
                <span className="text-xs text-text-tertiary">
                  {t('diffPage.hunk.remaining', { count: decisions.openCount })}
                </span>
              )}
              <SelectAllHunks decisions={decisions} disabled={resolving} />
              <span className="mx-1 h-4 w-px bg-border-default" aria-hidden />
            </>
          )}
          {/*
            The way out of answering every single edit (#393). Left out where the CLI would ask again after it
            (#777).

            Plain, not coloured like the two decisions beside it: it is an offer
            rather than the answer this screen is asking for. Disabled on the
            same condition as Confirm, because it answers this request the same
            way and additionally installs the session rule — offering it while
            nothing is ticked would read as "allow everything" and send a
            refusal.
          */}
          {preview.sessionAllowHolds !== false && (
            <>
              <button
                type="button"
                className="rounded border border-border-default px-3 py-1.5 text-sm text-text-secondary hover:bg-surface-hover disabled:opacity-50"
                disabled={resolving || (canPickHunks && decisions.keptCount === 0)}
                onClick={() => void resolve(true, true)}
              >
                {t('diffPage.allowAllEdits')}
              </button>
              <span className="mx-1 h-4 w-px bg-border-default" aria-hidden />
            </>
          )}
          <button
            type="button"
            className="rounded bg-state-success-bg px-3 py-1.5 text-sm text-state-success-fg disabled:opacity-50"
            // Nothing ticked is a refusal, and this button does not say that.
            // Confirming here would answer no while reading "confirm".
            disabled={resolving || (canPickHunks && decisions.keptCount === 0)}
            onClick={() => void resolve(true)}
          >
            {t('diffPage.confirm')}
          </button>
          <button
            type="button"
            className="rounded bg-state-error-bg px-3 py-1.5 text-sm text-state-error-fg disabled:opacity-50"
            disabled={resolving}
            onClick={() => void resolve(false)}
          >
            {t('diffPage.cancel')}
          </button>
        </div>
      </header>

      {/*
        Shown even while collapsed. Folded away, the header still carries both
        decisions, so a reviewer can approve from there — and an approval that
        would be held is exactly what this has to say before they press it.
      */}
      {baseChanged.change && (
        <BaseChangedBanner
          change={baseChanged.change}
          refreshing={baseChanged.refreshing}
          onRefresh={() => void baseChanged.refresh()}
        />
      )}

      {/*
        The diff takes the rest of the window and scrolls on its own, so the
        header — the file name and the two decisions — stays put however long
        the change is.
      */}
      {/* Collapsed, the header IS the panel: the file name, what is left to
          review, and both decisions all live there, so folding the diff away
          hides the code without hiding the question. */}
      {!collapsed && (
      <div className="min-h-0 flex-1 overflow-auto">
        <Suspense
          fallback={
            <div className="p-4 text-sm text-text-tertiary">{t('reviewDiff.loading')}</div>
          }
        >
          <ReviewDiffSurface
            /*
             * Remounted when the review is rebuilt against a different base
             * (#359).
             *
             * The renderer owns an edit session that outlives prop changes —
             * deliberately, so typing survives answering a hunk elsewhere. That
             * same persistence meant a refreshed base never reached the screen:
             * measured, React re-rendered with the new content (setPreview and
             * the following render both logged the new length) and the diff on
             * screen did not change at all.
             *
             * Keyed on the base rather than reset from inside, because the
             * session is the renderer's to own; a new base is a new review, and
             * a new review deserves a fresh one. Cheap in practice: this only
             * changes when the file actually moved under an open review.
             *
             * A digest rather than the length: replacing one character leaves
             * the length identical, and "the reviewer edited a line in place"
             * is the ordinary case here, not a corner one.
             */
            key={`${preview.filePath}:${baseKey}`}
            preview={preview}
            proposedContents={edited.contents}
            onEdit={edited.applyEdit}
            isHunkEdited={edited.isHunkEdited}
            onResetHunk={resetHunk}
            // Omitted when there is no split to pick from, which is what keeps
            // the per-hunk controls off that diff entirely.
            decisions={canPickHunks ? decisions : undefined}
          />
        </Suspense>
      </div>
      )}
    </div>
  );
}

/**
 * What the window is called, before the file name is known.
 *
 * Not translated, and deliberately: this is the tab label, which sits next to
 * source file names in an editor's tab strip. "Diff" reads the same to every
 * developer, and a localized word here would be the odd one out in that row.
 *
 * This is NOT licence to leave other strings in English. It holds because the
 * row this word sits in is filenames; anything inside the page sits beside
 * translated text and has to match it. The hunk buttons were left half-English
 * on exactly this reasoning once, and read as a bug.
 */
const DIFF_TITLE_PREFIX = 'Diff';

/**
 * The label before the file name arrives, and for a request with no file to
 * name. Spelled out rather than a bare "Diff" so a tab in this state reads as a
 * screen rather than a truncated title.
 */
const DIFF_TITLE_FALLBACK = 'Diff view';

/**
 * What this page should call the tab it is drawn in — or '' to leave the tab's
 * name alone.
 *
 * An overlay names nothing. It is drawn OVER a chat that still owns the tab, and
 * the IDE takes an editor tab's label from document.title and persists it: a
 * review shown as an overlay would rename the chat underneath, and the wrong
 * name would outlive the overlay. Settings hit exactly this and answers it the
 * same way (see settingsTabTitle).
 *
 * Exported so the rule can be asserted directly, without a window to inspect.
 */
export function diffTabTitle(fileName: string, isOverlay: boolean): string {
  if (isOverlay) return '';
  return fileName ? `${DIFF_TITLE_PREFIX}: ${fileName}` : DIFF_TITLE_FALLBACK;
}

/** Lines in [text], counting the way the backend's ranges do. */
function lineCount(text: string): number {
  if (text === '') return 0;
  const withoutTrailing = text.endsWith('\n') ? text.slice(0, -1) : text;
  return withoutTrailing.split('\n').length;
}
