import { InputModeValues, type InputMode } from '@/types/chatInput';

/** The order the desktop app lists the permission modes in. */
const MENU_ORDER: readonly InputMode[] = [
  InputModeValues.AUTO,
  InputModeValues.ASK_BEFORE_EDIT,
  InputModeValues.AUTO_EDIT,
  InputModeValues.PLAN,
  InputModeValues.BYPASS,
];

/**
 * The available modes in the order the next-gen composer lists them, in its menu and under Shift+Tab. The classic
 * composer keeps its own order (`MODE_CYCLE`) for both.
 */
export function modeMenuOrder(available: readonly InputMode[]): InputMode[] {
  return MENU_ORDER.filter((mode) => available.includes(mode));
}

/** The mode Shift+Tab goes to from `current`: the one after it in the menu, round to the first. */
export function nextModeInMenu(current: InputMode, available: readonly InputMode[]): InputMode {
  const order = modeMenuOrder(available);
  return order[(order.indexOf(current) + 1) % order.length];
}
