import { selectedText } from '../selection/selectedText';

/** `PointerEvent.button` for the main button. */
const MAIN_BUTTON = 0;

/** How long after its release a pointer still owns the changes of the selection: the page may hear of the last one late. */
const RELEASE_MS = 50;

/** How long a selection made without a pointer (Shift+Arrow, a phone's handles) has to rest before it is copied. */
const SETTLE_MS = 300;

const EDITABLE = 'input, textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';

/**
 * Copies the text the user highlights in one part of the page, once they have finished highlighting it (#822).
 *
 * The copy is the browser's own, the one Ctrl+C makes, so what the page adds to a copy (formatting, the IDE's
 * clipboard) happens here as well; see ClipboardReporter.
 *
 * A copy replaces what the clipboard held, so one is made only for a selection the user has just made:
 *
 * - With a pointer, on its release, and only when the selection changed since the press. A click on a button while
 *   some text is still highlighted is not a new selection: the message's copy button would lose what it copied.
 * - Without one, once the selection has stopped changing.
 * - Never for an empty or blank selection, and never for one in a text field, where selecting is how text is
 *   replaced, often with what is on the clipboard.
 */
export class SelectionCopier {
  private pointerHeld = false;
  private changed = false;
  private lastCopied = '';
  private timer: number | undefined;

  constructor(
    private readonly doc: Document,
    /** The part of the page whose text is copied. Asked each time, since the page may mount it later. */
    private readonly area: () => Node | null,
  ) {}

  /** Start watching selections. Returns the function that stops watching. */
  attach(): () => void {
    const onDown = () => {
      this.pointerHeld = true;
      this.changed = false;
      window.clearTimeout(this.timer);
    };
    const onUp = (event: Event) => {
      // Another button opens a menu or pastes; what it leaves selected was not highlighted to be copied.
      const isMain = event.type !== 'pointerup' || (event as PointerEvent).button === MAIN_BUTTON;
      // A press on highlighted text drops the highlight only after this event, so what is selected is read later.
      this.schedule(RELEASE_MS, () => {
        this.pointerHeld = false;
        if (isMain && this.changed) this.copy();
      });
    };
    const onSelectionChange = () => {
      this.changed = true;
      if (this.pointerHeld) return;
      // The page may report the end of a drag, or a redraw under the highlight, with the same text as before.
      this.schedule(SETTLE_MS, () => {
        if (selectedText(this.doc) !== this.lastCopied) this.copy();
      });
    };

    this.doc.addEventListener('pointerdown', onDown, true);
    this.doc.addEventListener('pointerup', onUp, true);
    this.doc.addEventListener('pointercancel', onUp, true);
    this.doc.addEventListener('selectionchange', onSelectionChange);
    return () => {
      window.clearTimeout(this.timer);
      this.doc.removeEventListener('pointerdown', onDown, true);
      this.doc.removeEventListener('pointerup', onUp, true);
      this.doc.removeEventListener('pointercancel', onUp, true);
      this.doc.removeEventListener('selectionchange', onSelectionChange);
    };
  }

  private schedule(ms: number, run: () => void): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(run, ms);
  }

  private copy(): void {
    this.changed = false;
    this.lastCopied = '';
    if (!this.isHighlightedInArea()) return;
    const text = selectedText(this.doc);
    if (text.trim() === '') return;
    this.lastCopied = text;
    if (this.doc.execCommand('copy')) return;
    // The browser makes its own copy only shortly after a press, and a long drag outlasts that.
    void this.doc.defaultView?.navigator.clipboard?.writeText(text).catch(() => {
      // There is no button to say no to; Ctrl+C still works.
    });
  }

  private isHighlightedInArea(): boolean {
    const area = this.area();
    const selection = this.doc.getSelection();
    if (!area || !selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
    if (this.doc.activeElement?.matches('input, textarea')) return false;
    const range = selection.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const element = common instanceof Element ? common : common.parentElement;
    return !element?.closest(EDITABLE) && range.intersectsNode(area);
  }
}
