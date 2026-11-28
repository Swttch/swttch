import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The placeholder to show: `full` where the composer is wide enough for all of it, `short` where it would be cut.
 *
 * It is measured rather than set by a breakpoint, because how long the line is depends on the language, the keys and the
 * font. Put `roomRef` on the element as wide as the editor, and `measure` inside it.
 */
export function useFittingPlaceholder(full: string, short: string) {
  const roomRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);

  useLayoutEffect(() => {
    const room = roomRef.current;
    const line = lineRef.current;
    if (!room || !line) return;
    const check = () => setCut(line.offsetWidth > room.clientWidth);
    check();
    // The room moves with the window and the buttons beside the editor, the line with the font.
    const observer = new ResizeObserver(check);
    observer.observe(room);
    observer.observe(line);
    return () => observer.disconnect();
  }, [full]);

  // The whole line, drawn where it cannot be seen and takes no place.
  const measure = (
    <span className="ng-placeholder-measure" aria-hidden="true">
      <span ref={lineRef}>{full}</span>
    </span>
  );

  return { placeholder: cut ? short : full, roomRef, measure };
}
