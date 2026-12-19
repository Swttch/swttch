import { describe, it, expect } from 'vitest';
import { joinTextCutByThinking, moveCutStructure } from '../joinTextCutByThinking';
import { LoadedMessageDto } from '../../../types';
import { LoadedMessageType, MessageRole } from '../../../dto/common';
import { AnyContentBlockDto, ContentBlockType } from '../../../dto/message/ContentBlockDto';

const thinking = (t: string) => ({ type: ContentBlockType.Thinking, thinking: t }) as unknown as AnyContentBlockDto;
const text = (t: string) => ({ type: ContentBlockType.Text, text: t }) as AnyContentBlockDto;
const toolUse = () => ({ type: ContentBlockType.ToolUse, id: 't', name: 'Read', input: {} }) as unknown as AnyContentBlockDto;

const assistant = (uuid: string, responseId: string | undefined, content: AnyContentBlockDto[]) =>
  ({
    type: LoadedMessageType.Assistant,
    uuid,
    message: { role: MessageRole.Assistant, id: responseId, content },
  }) as unknown as LoadedMessageDto;

const contentOf = (m: LoadedMessageDto) => m.message!.content as AnyContentBlockDto[];

const INTRO = 'Last 7 days.\n\n';
const HEADER = '| name | value |\n|---|---|\n';
const ROWS = '| a | 1 |\n| b | 2 |\n';
const CUT = `${INTRO}${HEADER}|`;
const REST = ` a | 1 |\n| b | 2 |\n\nAll good.`;
const WHOLE = `${HEADER}${ROWS}\nAll good.`;
const title = thinking('**Rechecking manual divisions**');

describe('moveCutStructure: tables (#832)', () => {
  it.each([
    ['after the opening pipe of a row', `${HEADER}|`, ' a | 1 |\n'],
    ['inside a cell', `${HEADER}| a`, 'bc | 1 |\n'],
    ['between two cells', `${HEADER}| a |`, ' 1 |\n'],
    ['after a line break', `${HEADER}| a | 1 |\n`, '| b | 2 |\n'],
    ['before a line break', `${HEADER}| a | 1 |`, '\n| b | 2 |\n'],
    ['inside the header', '| na', 'me | value |\n|---|---|\n| a | 1 |'],
    ['inside the line under the header', '| name | value |\n|--', '-|---|\n| a | 1 |'],
    ['after an escaped pipe', `${HEADER}| a \\|`, ' b | 1 |\n'],
  ])('moves a table cut %s', (_, before, after) => {
    expect(moveCutStructure(INTRO + before, after)).toEqual({ before: INTRO.slice(0, -1), after: before + after });
  });

  it('puts back the line break two whole rows lost between them', () => {
    expect(moveCutStructure(`${HEADER}| a | 1 |`, '| b | 2 |')?.after).toBe(`${HEADER}| a | 1 |\n| b | 2 |`);
  });

  it('moves the list item or the quote a table sits in with it', () => {
    const item = '- item\n\n  | n | v |\n  |---|---|\n  |';
    expect(moveCutStructure(`Intro\n\n${item}`, ' a | 1 |')).toEqual({ before: 'Intro\n', after: `${item} a | 1 |` });
    const quote = '> | n | v |\n> |---|---|\n> | a | 1 |\n';
    expect(moveCutStructure(quote, '> | b | 2 |')?.after).toBe(`${quote}> | b | 2 |`);
  });

  it.each([
    ['a sentence after a whole table', `${HEADER}| a | 1 |`, 'So the total is 1.'],
    ['a sentence with a pipe after a whole table', `${HEADER}| a | 1 |`, 'Run `a | b` next.'],
    ['a paragraph after a whole table', `${HEADER}| a | 1 |\n`, '\nSo the total is 1.'],
    ['a second table of its own', `${HEADER}| a | 1 |\n\n`, `${HEADER}| b | 2 |`],
    ['two sentences', 'Let me check.', 'It is fine.'],
    ['a sentence, then a table', 'Let me check.', `${HEADER}| a | 1 |`],
    ['a row with no words of the later text yet', `${HEADER}|`, ''],
  ])('leaves %s alone', (_, before, after) => {
    expect(moveCutStructure(before, after)).toBeNull();
  });
});

describe('moveCutStructure: code blocks (#832)', () => {
  it.each([
    ['inside a line', '```py\na = 1 /', ' b\nprint(a)\n```\n\nDone.'],
    ['between two lines', '```py\na = 1\n', 'b = 2\n```'],
    ['before the closing marker', '```py\na = 1\n', '```\n\nDone.'],
    ['before the line break of the closing marker', '```py\na = 1', '\n```'],
    ['with a longer marker', '````md\n```py\n', 'x\n````'],
    ['with tildes', '~~~\na\n', 'b\n~~~'],
    ['in a table the code shows', '```md\n| a | b |\n|--', '-|---|\n```'],
  ])('moves a block cut %s', (_, before, after) => {
    expect(moveCutStructure(INTRO + before, after)).toEqual({ before: INTRO.slice(0, -1), after: before + after });
  });

  it.each([
    ['a block that was never closed', '```py\na = 1\n', 'This is prose.'],
    ['a block never closed, then a new one', '```py\na = 1\n', 'Next:\n\n```js\nb\n```'],
    ['a closed block', '```py\na = 1\n```', 'Then:\n\n```\nb\n```'],
    ['a table inside a block that was never closed', '```\n| a |', '| b |'],
    ['inline code of three backticks', '```a``` is inline.', 'Then\n```\nb\n```'],
  ])('leaves %s alone', (_, before, after) => {
    expect(moveCutStructure(before, after)).toBeNull();
  });
});

describe('joinTextCutByThinking (#832)', () => {
  it('draws the table whole, under the thinking, while the reply is one entry', () => {
    const [joined] = joinTextCutByThinking([assistant('a', 'msg_1', [text(CUT), title, text(REST)])]);
    expect(contentOf(joined)).toEqual([text('Last 7 days.\n'), title, text(WHOLE)]);
  });

  it('draws it the same once every block is an entry of its own', () => {
    const joined = joinTextCutByThinking([
      assistant('a', 'msg_1', [text(CUT)]),
      assistant('b', 'msg_1', [title]),
      assistant('c', 'msg_1', [text(REST)]),
    ]);
    expect(joined.map(m => m.uuid)).toEqual(['a', 'b', 'c']);
    expect(joined.flatMap(contentOf)).toEqual([text('Last 7 days.\n'), title, text(WHOLE)]);
  });

  it('joins a table cut more than once', () => {
    const joined = joinTextCutByThinking([
      assistant('a', 'msg_1', [text(CUT), title]),
      assistant('b', 'msg_1', [text(' a | 1 |\n| b'), thinking('')]),
      assistant('c', 'msg_1', [text(' | 2 |\n\nAll good.')]),
    ]);
    expect(joined.flatMap(contentOf)).toEqual([text('Last 7 days.\n'), title, thinking(''), text(WHOLE)]);
  });

  it('drops an entry that held nothing but the start of the table', () => {
    const joined = joinTextCutByThinking([
      assistant('a', 'msg_1', [text(`${HEADER}|`)]),
      assistant('b', 'msg_1', [title]),
      assistant('c', 'msg_1', [text(REST)]),
    ]);
    expect(joined.map(m => m.uuid)).toEqual(['b', 'c']);
  });

  it.each([
    ['two responses', [assistant('a', 'msg_1', [text(CUT), title]), assistant('b', 'msg_2', [text(REST)])]],
    ['entries without a response id', [assistant('a', undefined, [text(CUT), title]), assistant('b', undefined, [text(REST)])]],
    ['a tool call in between', [assistant('a', 'msg_1', [text(CUT), title, toolUse(), text(REST)])]],
    ['two complete texts', [assistant('a', 'msg_1', [text('Let me check.'), title, text('It is fine.')])]],
  ])('hands back the same list for %s', (_, input) => {
    expect(joinTextCutByThinking(input)).toBe(input);
  });

  it('does not touch the input', () => {
    const input = [assistant('a', 'msg_1', [text(CUT), title, text(REST)])];
    const before = JSON.stringify(input);
    joinTextCutByThinking(input);
    expect(JSON.stringify(input)).toBe(before);
  });

  // A new object draws its row again, and this runs for every word of a reply streaming below (#680).
  it('hands back the same entry while nothing in it changed, and a new one when the text grew', () => {
    const start = assistant('a', 'msg_1', [text(CUT), title]);
    const end = assistant('b', 'msg_1', [text(REST)]);
    const first = joinTextCutByThinking([start, end]);
    const again = joinTextCutByThinking([start, end, assistant('c', 'msg_2', [text('More.')])]);
    expect(again[0]).toBe(first[0]);
    expect(again[1]).toBe(first[1]);

    const grown = joinTextCutByThinking([start, assistant('b', 'msg_1', [text(`${REST} Really.`)])]);
    expect(grown[0]).toBe(first[0]);
    expect(contentOf(grown[1])).toEqual([text(`${WHOLE} Really.`)]);
  });
});
