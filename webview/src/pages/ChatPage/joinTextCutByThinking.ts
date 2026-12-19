import { LoadedMessageDto, isContentBlockArray } from '../../types';
import { LoadedMessageType } from '../../dto/common';
import { AnyContentBlockDto, ContentBlockType, TextBlockDto } from '../../dto/message/ContentBlockDto';
import { responseIdOf } from './mergeSplitThinkingMessages';

/** A line of a table as models write it: it opens with a pipe, inside a quote or a list item as well. */
const isRow = (line: string): boolean => /^[\s>]*\|/.test(line);

/** The pipes of a row that separate cells: an escaped one is part of a cell's text. */
const separators = (row: string): number => row.match(/(?<!\\)\|/g)?.length ?? 0;

/** Whether a row holds every cell its header has and is closed by a pipe. A cut row misses one or the other. */
const isWholeRow = (row: string, header: string): boolean =>
  /[^\\]\|\s*$/.test(row) && separators(row) >= separators(header.trimEnd());

/**
 * Where the list item or quote a line sits in begins: an indented line means nothing without the lines that
 * indent it, so they move with it.
 */
function blockStart(lines: string[], at: number): number {
  let start = at;
  while (start > 0 && (lines[start] === '' || /^\s/.test(lines[start]))) start -= 1;
  return start;
}

const FENCE = /^[\s>]*(`{3,}|~{3,})(.*)$/;

/** The code block still open at the end of these lines: the line that opened it and its marker. */
function openFence(lines: string[]): { line: number; marker: string } | null {
  let open: { line: number; marker: string } | null = null;
  lines.forEach((text, line) => {
    const fence = FENCE.exec(text);
    if (!fence) return;
    const [, marker, info] = fence;
    if (open === null) {
      // Backticks after the marker make it inline code, not the start of a block.
      if (marker[0] === '~' || !info.includes('`')) open = { line, marker };
    } else if (closes(marker, info, open.marker)) {
      open = null;
    }
  });
  return open;
}

const closes = (marker: string, info: string, opener: string): boolean =>
  marker[0] === opener[0] && marker.length >= opener.length && info.trim() === '';

/**
 * The code block the text breaks off in, when `after` closes it. A block the model forgot to close is not one that
 * was cut: the text after it would turn into code, so the closing marker has to be there.
 */
function cutCode(lines: string[], open: { line: number; marker: string }, after: string): Cut | null {
  const fence = after.split('\n').slice(1).map((line) => FENCE.exec(line)).find((found) => found !== null);
  // The marker itself can be the first thing the later text holds, when the earlier one ended with a line break.
  const first = lines[lines.length - 1] === '' ? FENCE.exec(after.split('\n')[0]) : null;
  const closing = first ?? fence;
  if (!closing || !closes(closing[1], closing[2], open.marker)) return null;
  return { line: blockStart(lines, open.line), glue: '' };
}

/** A place to cut the earlier text at, and what goes between it and the later text. */
interface Cut {
  line: number;
  glue: string;
}

/** The table the text breaks off in, when `after` goes on with its rows. */
function cutTable(lines: string[], after: string): Cut | null {
  // A text that ends with a line break stopped between two rows: the last element is the empty line after it.
  const betweenRows = lines[lines.length - 1] === '';
  const last = betweenRows ? lines.length - 2 : lines.length - 1;
  let first = last + 1;
  while (first > 0 && isRow(lines[first - 1])) first -= 1;
  if (first > last) return null;

  const line = blockStart(lines, first);
  const [rest, next] = after.split('\n');
  if (betweenRows) return isRow(rest) ? { line, glue: '' } : null;
  // The break between the two rows can be the later text's first character.
  if (rest.trim() === '') return next !== undefined && isRow(next) ? { line, glue: '' } : null;
  if (isWholeRow(lines[last], lines[first])) return isRow(rest) ? { line, glue: '\n' } : null;
  // The row itself was cut: the later text finishes it, so it has at least the pipe that closes it.
  return separators(rest) > 0 ? { line, glue: '' } : null;
}

/**
 * Split `before` where the structure it leaves unfinished begins, if `after` is the rest of that structure.
 * Returns the two texts as they are to be drawn, or null when each stands on its own.
 */
export function moveCutStructure(before: string, after: string): { before: string; after: string } | null {
  const lines = before.split('\n');
  const fence = openFence(lines);
  const cut = fence ? cutCode(lines, fence, after) : cutTable(lines, after);
  if (!cut) return null;
  const head = lines.slice(0, cut.line).join('\n');
  return { before: head, after: lines.slice(cut.line).join('\n') + cut.glue + after };
}

/** The copy last made of an entry. The same copy is handed back while it holds the same blocks (see `rebuilt` in mergeToolResults). */
const copies = new WeakMap<LoadedMessageDto, LoadedMessageDto>();

function sameBlocks(a: AnyContentBlockDto[], b: AnyContentBlockDto[]): boolean {
  return a.length === b.length && a.every((block, i) => {
    const other = b[i];
    if (block === other) return true;
    return block.type === ContentBlockType.Text && other.type === ContentBlockType.Text
      && (block as TextBlockDto).text === (other as TextBlockDto).text;
  });
}

function withBlocks(message: LoadedMessageDto, content: AnyContentBlockDto[]): LoadedMessageDto {
  const known = copies.get(message);
  if (known && sameBlocks(known.message!.content as AnyContentBlockDto[], content)) return known;
  const copy = { ...message, message: { ...message.message!, content } } as LoadedMessageDto;
  copies.set(message, copy);
  return copy;
}

/**
 * Put back together a table or a code block that one response broke off to think in the middle of (#832).
 *
 * A model can stop in the middle of a row, think, and go on with the same row in a new text block. Each text block
 * is drawn as a markdown document of its own, so the first showed a table with an empty row and the second, which
 * has no header, a paragraph full of pipes.
 *
 * The unfinished table moves to the text that finishes it: what was written before the table, the thinking, then
 * the whole table. Nothing is lost and the thinking itself is left alone, shown or not. Two texts that are each
 * complete stay where they are, which is the usual case.
 *
 * Only blocks of one response are joined. They are one entry's blocks while the reply streams and an entry each
 * once the session is read back from its file, so both are looked at. Returns a new array; the input is not mutated.
 */
export function joinTextCutByThinking(messages: LoadedMessageDto[]): LoadedMessageDto[] {
  /** The blocks of the entries something moved in or out of. */
  const changed = new Map<number, AnyContentBlockDto[]>();
  /** The last text seen, while nothing but thinking has followed it. */
  let open: { entry: number; block: number; thought: boolean } | null = null;
  let responseId: string | undefined;

  messages.forEach((message, entry) => {
    const content = message.message?.content;
    const id = responseIdOf(message);
    if (message.type !== LoadedMessageType.Assistant || !isContentBlockArray(content)) {
      open = null;
      return;
    }
    if (id === undefined || id !== responseId) open = null;
    responseId = id;

    content.forEach((block, at) => {
      if (block.type === ContentBlockType.Thinking) {
        if (open) open = { ...open, thought: true };
        return;
      }
      if (block.type !== ContentBlockType.Text) {
        open = null;
        return;
      }
      if (open?.thought) {
        const from = changed.get(open.entry) ?? (messages[open.entry].message!.content as AnyContentBlockDto[]);
        const earlier = from[open.block] as TextBlockDto;
        const moved = moveCutStructure(earlier.text, (block as TextBlockDto).text);
        if (moved) {
          const rest = [...from];
          rest[open.block] = { ...earlier, text: moved.before };
          changed.set(open.entry, rest);
          const into = [...(changed.get(entry) ?? content)];
          into[at] = { ...block, text: moved.after } as TextBlockDto;
          changed.set(entry, into);
        }
      }
      open = { entry, block: at, thought: false };
    });
  });

  if (changed.size === 0) return messages;
  return messages.flatMap((message, entry) => {
    const blocks = changed.get(entry);
    if (!blocks) return [message];
    // A text that was nothing but the start of the table has nothing left to draw.
    const left = blocks.filter((block) => block.type !== ContentBlockType.Text || (block as TextBlockDto).text.trim() !== '');
    return left.length === 0 ? [] : [withBlocks(message, left)];
  });
}
