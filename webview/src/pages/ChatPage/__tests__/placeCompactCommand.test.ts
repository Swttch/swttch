import { describe, it, expect } from 'vitest';
import { placeCompactCommand } from '../placeCompactCommand';
import { LoadedMessageDto } from '../../../types';
import { LoadedMessageType } from '../../../dto/common';

function user(uuid: string, content: string, extra: Partial<LoadedMessageDto> = {}): LoadedMessageDto {
  return { type: LoadedMessageType.User, uuid, message: { role: 'user', content }, ...extra } as LoadedMessageDto;
}

function boundary(uuid: string, extra: Partial<LoadedMessageDto> = {}): LoadedMessageDto {
  return { type: 'system', subtype: 'compact_boundary', uuid, ...extra } as LoadedMessageDto;
}

/** An entry the CLI writes for its own records: no uuid, no parent. */
function bookkeeping(): LoadedMessageDto {
  return { type: 'data-flow-records', snapshot: {} } as unknown as LoadedMessageDto;
}

function attachment(uuid: string, parentUuid: string): LoadedMessageDto {
  return { type: 'attachment', uuid, parentUuid, attachment: { type: 'instructions' } } as unknown as LoadedMessageDto;
}

const SUMMARY = 'This session is being continued from a previous conversation that ran out of context.';
const CAVEAT = '<local-command-caveat>The command below was run directly in the terminal</local-command-caveat>';
const COMMAND = '<command-name>/compact</command-name>\n<command-message>compact</command-message>';
const OUTPUT = '<local-command-stdout>Compacted</local-command-stdout>';

/** What the CLI writes for a manual /compact: file order is boundary, summary, caveat, command, output. */
function manualCompact(extra: { commandAt?: string } = {}): LoadedMessageDto[] {
  return [
    boundary('b', { timestamp: '2026-11-22T10:29:06.970Z' }),
    user('s', SUMMARY, { parentUuid: 'b', isCompactSummary: true, timestamp: '2026-11-22T10:29:06.951Z' }),
    user('cv', CAVEAT, { parentUuid: 's', isMeta: true, timestamp: '2026-11-22T10:28:57.656Z' }),
    user('cm', COMMAND, { parentUuid: 'cv', timestamp: extra.commandAt ?? '2026-11-22T10:28:57.656Z' }),
    user('o', OUTPUT, { parentUuid: 'cm', timestamp: '2026-11-22T10:29:07.589Z' }),
  ];
}

const ids = (list: LoadedMessageDto[]) => list.map((m) => m.uuid);

describe('placeCompactCommand', () => {
  it('moves the caveat and the command it was typed with to just before the boundary', () => {
    const list = [user('q', 'hello'), ...manualCompact()];
    expect(ids(placeCompactCommand(list))).toEqual(['q', 'cv', 'cm', 'b', 's', 'o']);
  });

  it('does not edit the entries, only their order', () => {
    const list = manualCompact();
    const placed = placeCompactCommand(list);
    expect(placed.find((m) => m.uuid === 'cm')).toBe(list[3]);
    expect(placed.find((m) => m.uuid === 'b')).toBe(list[0]);
  });

  it('returns the same array when there is no compaction', () => {
    const list = [user('q', 'hello'), user('a', 'world')];
    expect(placeCompactCommand(list)).toBe(list);
  });

  it('leaves an automatic compaction alone: no /compact command follows the summary', () => {
    const list = [
      boundary('b', { timestamp: '2026-11-22T10:29:06.970Z' }),
      user('s', SUMMARY, { parentUuid: 'b', isCompactSummary: true, timestamp: '2026-11-22T10:29:06.951Z' }),
      user('n', 'next question', { parentUuid: 's' }),
      user('n2', 'another', { parentUuid: 'n' }),
    ];
    expect(placeCompactCommand(list)).toBe(list);
  });

  it('leaves a command written after the summary where it is', () => {
    const list = manualCompact({ commandAt: '2026-11-22T10:29:09.000Z' });
    expect(placeCompactCommand(list)).toBe(list);
  });

  it('leaves a run whose chain does not link up alone', () => {
    const list = manualCompact();
    list[3] = user('cm', COMMAND, { parentUuid: 'somewhere-else', timestamp: '2026-11-22T10:28:57.656Z' });
    expect(placeCompactCommand(list)).toBe(list);
  });

  it('puts each of two compactions in order', () => {
    const second = manualCompact().map((m) => ({ ...m, uuid: `${m.uuid}2`, parentUuid: m.parentUuid ? `${m.parentUuid}2` : m.parentUuid }) as LoadedMessageDto);
    const list = [...manualCompact(), user('mid', 'between', { parentUuid: 'o' }), ...second];
    expect(ids(placeCompactCommand(list))).toEqual(['cv', 'cm', 'b', 's', 'o', 'mid', 'cv2', 'cm2', 'b2', 's2', 'o2']);
  });

  it('does nothing for a run that is cut off at the end of the list', () => {
    const list = manualCompact().slice(0, 3);
    expect(placeCompactCommand(list)).toBe(list);
  });

  // CLI 2.1.332 writes a bookkeeping entry without a uuid between the boundary and the summary (#760).
  it('finds the run past an entry without a uuid between the boundary and the summary, and keeps that entry', () => {
    const [b, s, cv, cm, o] = manualCompact();
    const before = bookkeeping();
    const between = bookkeeping();
    const list = [before, b, between, s, cv, cm, o];
    const placed = placeCompactCommand(list);
    expect(placed).toEqual([before, cv, cm, b, between, s, o]);
    expect(placed).toHaveLength(list.length);
    expect(placed[4]).toBe(between);
  });

  it('keeps entries without a uuid that stand between the summary, the caveat and the command', () => {
    const [b, s, cv, cm, o] = manualCompact();
    const first = bookkeeping();
    const second = bookkeeping();
    const placed = placeCompactCommand([b, s, first, cv, second, cm, o]);
    expect(placed).toEqual([cv, cm, b, s, first, second, o]);
  });

  it('follows the parent chain from the summary through attachments to the boundary', () => {
    const [b, s, cv, cm, o] = manualCompact();
    const list = [
      b,
      bookkeeping(),
      attachment('at1', 'b'),
      attachment('at2', 'at1'),
      { ...s, parentUuid: 'at2' },
      cv,
      cm,
      o,
    ];
    expect(ids(placeCompactCommand(list))).toEqual(['cv', 'cm', 'b', undefined, 'at1', 'at2', 's', 'o']);
  });

  it('leaves an automatic compaction with attachments before its summary alone', () => {
    const list = [
      boundary('b', { timestamp: '2026-11-26T03:47:17.401Z' }),
      bookkeeping(),
      attachment('at1', 'b'),
      attachment('at2', 'at1'),
      user('s', SUMMARY, { parentUuid: 'at2', isCompactSummary: true, timestamp: '2026-11-26T03:47:17.390Z' }),
      user('n', 'next question', { parentUuid: 's', timestamp: '2026-11-26T03:48:00.000Z' }),
    ];
    expect(placeCompactCommand(list)).toBe(list);
  });

  it('leaves a run alone when the attachments before the summary do not lead to a boundary', () => {
    const [b, s, cv, cm, o] = manualCompact();
    const list = [b, attachment('at1', 'somewhere-else'), { ...s, parentUuid: 'at1' }, cv, cm, o];
    expect(placeCompactCommand(list)).toBe(list);
  });
});
