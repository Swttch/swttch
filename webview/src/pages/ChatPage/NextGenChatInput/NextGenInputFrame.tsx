import type { HTMLAttributes, ReactNode } from 'react';
import './nextGenChatInput.css';

interface Props {
  /** Paints the drop state, as a drop is about to land. */
  isDragOver?: boolean;
  /**
   * Floating children positioned against the box: dropdowns that open upward, overlays that cover it. Rendered before
   * everything else so their absolute positioning resolves against the box.
   */
  overlays?: ReactNode;
  /** Inside the box, over the editor's row: attachment previews, errors. */
  aboveEditor?: ReactNode;
  /** The editor's row, start side. */
  boxStart?: ReactNode;
  /** The editor. */
  editor: ReactNode;
  /** The editor's row, end side. */
  boxEnd?: ReactNode;
  /** The row under the box, start side. */
  barStart?: ReactNode;
  /** The row under the box, end side. */
  barEnd?: ReactNode;
  /** Something is being put together here: a narrow composer gives the editor a row of its own. */
  expanded?: boolean;
  /** What the composer's root listens to. */
  rootProps?: HTMLAttributes<HTMLDivElement>;
}

/**
 * The next-gen composer's frame, drawn after the desktop app's: a rounded box holding one row (a button, the editor,
 * the buttons that act on it), and the session's settings in a row under the box. The buttons stay on the editor's
 * last line as the text grows.
 *
 * The classic composer's frame is `ChatInput/InputFrame`, which the agent and side question composers use too. Like
 * it, this is markup only.
 */
export function NextGenInputFrame(props: Props) {
  const { isDragOver, overlays, aboveEditor, boxStart, editor, boxEnd, barStart, barEnd, expanded, rootProps } = props;

  return (
    <div {...rootProps} className="ng-composer" data-expanded={expanded || undefined}>
      <div className={`ng-box relative ${isDragOver ? 'ng-box--drag-over' : ''}`}>
        {overlays}
        {aboveEditor}
        <div className="ng-row flex items-end">
          <div className="ng-box-start shrink-0 flex items-center">{boxStart}</div>
          <div className="ng-editor relative flex-1 min-w-0">{editor}</div>
          <div className="ng-box-end shrink-0 flex items-center">{boxEnd}</div>
        </div>
      </div>
      {/* Both sides allow shrinking (`min-w-0`) so tags ellipsize instead of wrapping when the composer is narrow
          (issue #217). */}
      <div className="ng-bar flex items-center justify-between">
        <div className="flex items-center gap-1 min-w-0">{barStart}</div>
        <div className="flex items-center gap-1 min-w-0">{barEnd}</div>
      </div>
    </div>
  );
}
