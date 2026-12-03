/**
 * Reading the long-lived token `claude setup-token` prints (#766).
 *
 * The screen is a terminal UI that redraws itself. Two things follow from that.
 *
 * The token sits on its own line, and the next line, "Store this token securely…", follows after
 * a cursor-movement sequence rather than a space. Removing the escape sequences from the output
 * (as one does to read a URL) glues the two together, and the token then ends in "Store". That
 * token is five characters too long, and `claude auth status` still calls it valid, so the
 * mistake only shows when a chat is sent with it.
 *
 * And a terminal on Windows redraws only what changed, so a character the screen already held is
 * not sent again: the stream carries "sk-ant-", a cursor move one column to the right, and then
 * "at01-…". Reading the stream as text loses the skipped "o". So the screen is rebuilt the way a
 * terminal would draw it, and the token is read from the finished rows.
 */

const TOKEN_PATTERN = /sk-ant-oat01-[A-Za-z0-9_-]+/g;

interface Cell {
  ch: string;
  /** The order the cell was written in, to tell what was drawn after the token. */
  seq: number;
}

/** The rows a terminal would show after [raw], as sparse cell maps. Only what the token needs. */
function drawScreen(raw: string): { rows: Map<number, Map<number, Cell>>; breaks: number[] } {
  const rows = new Map<number, Map<number, Cell>>();
  let row = 0;
  let col = 0;
  let seq = 0;
  /** For each line break, how many cells had been written when it came. */
  const breaks: number[] = [];
  const rowOf = (r: number): Map<number, Cell> => {
    let cells = rows.get(r);
    if (!cells) rows.set(r, (cells = new Map()));
    return cells;
  };
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\x1b') {
      const next = raw[i + 1];
      if (next === '[') {
        let j = i + 2;
        while (j < raw.length && !/[@-~]/.test(raw[j])) j++;
        if (j >= raw.length) break; // the sequence is still arriving
        const params = raw.slice(i + 2, j).replace(/^[?>=]/, '');
        const nums = params.split(';').map((p) => (p === '' ? NaN : parseInt(p, 10)));
        const n = Number.isNaN(nums[0]) ? 1 : nums[0];
        switch (raw[j]) {
          case 'A': row = Math.max(0, row - n); break;
          case 'B': row += n; break;
          case 'C': col += n; break;
          case 'D': col = Math.max(0, col - n); break;
          case 'G': col = Math.max(0, n - 1); break;
          case 'H':
          case 'f':
            row = Math.max(0, (Number.isNaN(nums[0]) ? 1 : nums[0]) - 1);
            col = Math.max(0, (Number.isNaN(nums[1] ?? NaN) ? 1 : nums[1]) - 1);
            break;
          case 'K': {
            const mode = Number.isNaN(nums[0]) ? 0 : nums[0];
            const cells = rowOf(row);
            for (const c of [...cells.keys()]) {
              if (mode === 2 || (mode === 0 && c >= col) || (mode === 1 && c <= col)) cells.delete(c);
            }
            break;
          }
          case 'J':
            if (nums[0] === 2 || nums[0] === 3) rows.clear();
            break;
          case 'X': {
            const cells = rowOf(row);
            for (let c = col; c < col + n; c++) cells.delete(c);
            break;
          }
          default:
            break; // colours, modes and the like change nothing about where text sits
        }
        i = j + 1;
        continue;
      }
      if (next === ']') {
        // A title or link: ends at BEL or ESC \.
        let j = i + 2;
        while (j < raw.length && raw[j] !== '\x07' && !(raw[j] === '\x1b' && raw[j + 1] === '\\')) j++;
        i = raw[j] === '\x07' ? j + 1 : j + 2;
        continue;
      }
      i += 2;
      continue;
    }
    if (ch === '\r') col = 0;
    else if (ch === '\n') {
      row += 1;
      breaks.push(seq);
    }
    else if (ch >= ' ') {
      rowOf(row).set(col, { ch, seq: seq++ });
      col += 1;
    }
    i++;
  }
  return { rows, breaks };
}

/**
 * The token in [raw] terminal output, or null while it has not been printed completely. A token
 * that is the last thing drawn may still be growing, so it is only accepted once something else
 * has been drawn after it.
 */
export function extractSetupToken(raw: string): string | null {
  const { rows, breaks } = drawScreen(raw);
  let found: string | null = null;
  for (const [rowIndex, cells] of rows) {
    const columns = [...cells.keys()].sort((a, b) => a - b);
    // Spaces are cells too; a gap (a cell left alone by the redraw) reads as a space.
    let text = '';
    const at: number[] = [];
    let last = -1;
    for (const c of columns) {
      while (last >= 0 && last + 1 < c) {
        text += ' ';
        at.push(-1);
        last++;
      }
      text += cells.get(c)!.ch;
      at.push(c);
      last = c;
    }
    for (const match of text.matchAll(TOKEN_PATTERN)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      let tokenSeq = -1;
      for (let k = start; k < end; k++) tokenSeq = Math.max(tokenSeq, cells.get(at[k])?.seq ?? -1);
      // A line break after the token ends it just as text drawn after it does.
      let drawnAfter = breaks.some((b) => b > tokenSeq);
      for (const [otherRow, otherCells] of rows) {
        for (const [c, cell] of otherCells) {
          const inToken = otherRow === rowIndex && at.slice(start, end).includes(c);
          if (!inToken && cell.ch !== ' ' && cell.seq > tokenSeq) drawnAfter = true;
        }
      }
      if (drawnAfter) found = match[0];
    }
  }
  return found;
}
