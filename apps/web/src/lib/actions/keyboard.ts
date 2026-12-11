import type { Attachment } from 'svelte/attachments';

/** True when keystrokes on `target` belong to text editing, so board shortcuts must not fire. */
export const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable]') !== null);

/** A dialog, popover or menu is open, so board keys are not meant for the board. */
export const isOverlayOpen = (): boolean =>
  document.querySelector('dialog[open], [role="dialog"], [role="menu"]') !== null;

/** True when Enter on `target` activates it: a button, link or similar control. */
export const isActivatable = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'button, a[href], summary, select, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="switch"]',
  ) !== null;

export const isMacPlatform = (): boolean =>
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

const OPEN_FIELD = 'modelboard:open-field';

/**
 * For an element marked `data-primary-field` that is not a text field itself (a note not being
 * edited): `open` shows the field when Enter asks for it.
 */
export const opensField =
  (open: () => void): Attachment<HTMLElement> =>
  (node) => {
    node.addEventListener(OPEN_FIELD, open);
    return () => {
      node.removeEventListener(OPEN_FIELD, open);
    };
  };

/**
 * Focuses the text field of the item shown full screen, else of the active board window: the
 * element marked `data-primary-field`, or the field it opens (`opensField`). False when there
 * is none.
 */
export const focusActiveField = (): boolean => {
  const root =
    document.querySelector('[data-item-fullscreen]') ??
    document.querySelector('[data-board-item][data-active]');
  const field = root?.querySelector<HTMLElement>('[data-primary-field]');
  if (!field) return false;
  if (isEditableTarget(field)) field.focus();
  else field.dispatchEvent(new Event(OPEN_FIELD));
  return true;
};

/** Drops the focus to the page, so keys typed next reach no old field or button. */
export const releaseFocus = (): void => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

/** Drops the focus when it is in a board window other than the active one. */
export const releaseFocusOutsideActive = (): void => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement)) return;
  const window = focused.closest('[data-board-item]');
  if (window && !window.hasAttribute('data-active')) focused.blur();
};

/** Takes the focus out of a text field, to the nearest focusable container (a chat), if any. */
export const leaveField = (field: HTMLElement): void => {
  const holder = field.parentElement?.closest<HTMLElement>('[tabindex]');
  if (holder) holder.focus({ preventScroll: true });
  else field.blur();
};
