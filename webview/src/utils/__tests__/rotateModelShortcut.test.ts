import { describe, it, expect } from 'vitest';
import { RotateModelShortcut } from '@/shared';
import { isRotateModelShortcut, rotateModelCombos } from '../rotateModelShortcut';

const stroke = (patch: Partial<Parameters<typeof isRotateModelShortcut>[0]>) => ({
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  key: '',
  ...patch,
});

const cmdShiftPeriod = stroke({ metaKey: true, shiftKey: true, key: '>', code: 'Period' });
const ctrlShiftPeriod = stroke({ ctrlKey: true, shiftKey: true, key: '.', code: 'Period' });
const altM = stroke({ altKey: true, key: 'm', code: 'KeyM' });

describe('isRotateModelShortcut', () => {
  it('keeps the built-in keys when nothing was ever chosen', () => {
    expect(isRotateModelShortcut(cmdShiftPeriod, {})).toBe(true);
    expect(isRotateModelShortcut(ctrlShiftPeriod, {})).toBe(true);
    expect(isRotateModelShortcut(altM, {})).toBe(false);
  });

  it('reads an unknown stored mode as the built-in keys', () => {
    expect(isRotateModelShortcut(ctrlShiftPeriod, { rotateModelShortcut: 'bogus' })).toBe(true);
  });

  it('answers no key at all when it is off, so the key is free for the IDE', () => {
    const off = { rotateModelShortcut: RotateModelShortcut.Off };
    expect(isRotateModelShortcut(cmdShiftPeriod, off)).toBe(false);
    expect(isRotateModelShortcut(ctrlShiftPeriod, off)).toBe(false);
  });

  it('answers only the recorded key in custom mode, and the built-in keys stop working', () => {
    const custom = { rotateModelShortcut: RotateModelShortcut.Custom, rotateModelShortcutCustom: 'Alt+M' };
    expect(isRotateModelShortcut(altM, custom)).toBe(true);
    expect(isRotateModelShortcut(ctrlShiftPeriod, custom)).toBe(false);
  });

  it('binds nothing for a custom mode with no recorded key, rather than falling back', () => {
    const empty = { rotateModelShortcut: RotateModelShortcut.Custom, rotateModelShortcutCustom: null };
    expect(isRotateModelShortcut(ctrlShiftPeriod, empty)).toBe(false);
    expect(rotateModelCombos(empty)).toEqual([]);
  });
});

describe('rotateModelCombos', () => {
  it('names the key the help list should show for each mode', () => {
    expect(rotateModelCombos({})).toEqual(['Mod+Shift+.']);
    expect(rotateModelCombos({ rotateModelShortcut: RotateModelShortcut.Off })).toEqual([]);
    expect(
      rotateModelCombos({ rotateModelShortcut: RotateModelShortcut.Custom, rotateModelShortcutCustom: 'Alt+M' }),
    ).toEqual(['Alt+M']);
  });
});
