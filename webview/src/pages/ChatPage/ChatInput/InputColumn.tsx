import type { ReactNode } from 'react';

/**
 * The place the chat input stands in: the chat column's width, its side margins, and the space above and below the
 * box. Nothing in it knows what is drawn inside.
 *
 * The session input and the archived session bar both stand here, so a change to the column (its width, the margins,
 * the gap under the box) moves the two together, and the bar always covers exactly the place the input was.
 * `className` is for what the place needs to be told about itself, such as `h-full` when it must fill a box.
 *
 * The side margin of a narrow chat and the space under and over the box are `--chat-input-px`, `--chat-input-pb` and
 * `--chat-input-pt`, which the chat page sets where its composer differs: the next-gen one stands closer to the sides
 * and the bottom, as the desktop app's does, and has nothing over it, because its strip is painted and the transcript
 * runs right up to the box.
 */
export function InputColumn({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`w-full max-w-[var(--chat-column-max,44rem)] mx-auto px-[var(--chat-input-px,1rem)] sm:px-[var(--chat-column-px,1rem)] pb-[var(--chat-input-pb,1rem)] pt-[var(--chat-input-pt,0.5rem)] ${className}`}
    >
      {children}
    </div>
  );
}
