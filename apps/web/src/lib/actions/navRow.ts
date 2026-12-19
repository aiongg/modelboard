import { matchShortcut, resolveBindings } from '../core/shortcuts.ts';
import { isMacPlatform } from './keyboard.ts';

/** Marks a side nav row: the element its swipe moves and its menu raises. */
export const NAV_ROW_ATTR = 'data-nav-row';

/** Marks a row's button, the one that opens it and takes the focus. */
export const NAV_ROW_BUTTON_ATTR = 'data-nav-row-button';

/** The side nav row under `point`, e.g. a held finger. */
export const navRowAt = (point: { x: number; y: number }): HTMLElement | null => {
  const row = document.elementFromPoint(point.x, point.y)?.closest(`[${NAV_ROW_ATTR}]`);
  return row instanceof HTMLElement ? row : null;
};

const rowButtons = (scope: ParentNode): HTMLElement[] => [
  ...scope.querySelectorAll<HTMLElement>(`[${NAV_ROW_BUTTON_ATTR}]`),
];

/** Focuses the row button `step` rows from `from` in its nav, if there is one. */
const focusRow = (from: HTMLElement, step: 1 | -1): void => {
  const buttons = rowButtons(from.closest('nav') ?? document);
  buttons[buttons.indexOf(from) + step]?.focus();
};

/**
 * Notes where the row button `button` is, and returns what focuses it again after an action,
 * once the page has updated: the row now in its place when the action took it away.
 */
export const refocusRow = (button: HTMLElement): (() => void) => {
  const scope = button.closest('nav') ?? document;
  const at = rowButtons(scope).indexOf(button);
  return () => {
    requestAnimationFrame(() => {
      if (button.isConnected) {
        button.focus({ preventScroll: true });
        return;
      }
      const buttons = rowButtons(scope);
      buttons[Math.min(at, buttons.length - 1)]?.focus();
    });
  };
};

const keepFocus = (button: HTMLElement, act: () => void): void => {
  const refocus = refocusRow(button);
  act();
  refocus();
};

export interface NavRowKeys {
  readonly pin: () => void;
  readonly close: () => void;
  readonly menu: () => void;
}

const bindings = resolveBindings();

/**
 * The `keydown` listener of a row's button: P pins or unpins, E is Done (or closes a chat),
 * Shift+F10 or the Menu key opens its menu, and the arrows move to the row above or below.
 * Enter opens the row as the button does.
 */
export const navRowKeydown =
  (keys: NavRowKeys) =>
  (event: KeyboardEvent): void => {
    if (event.defaultPrevented || !(event.currentTarget instanceof HTMLElement)) return;
    const row = event.currentTarget;
    const id = matchShortcut(event, { typing: false, mac: isMacPlatform() }, bindings);
    switch (id) {
      case 'rowPin':
        keepFocus(row, keys.pin);
        break;
      case 'rowClose':
        keepFocus(row, keys.close);
        break;
      case 'rowMenu':
      case 'rowMenuKey':
        keys.menu();
        break;
      case 'rowUp':
        focusRow(row, -1);
        break;
      case 'rowDown':
        focusRow(row, 1);
        break;
      default:
        return;
    }
    event.preventDefault();
  };
