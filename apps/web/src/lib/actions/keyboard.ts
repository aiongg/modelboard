/** True when keystrokes on `target` belong to text editing, so board shortcuts must not fire. */
export const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable]') !== null);

/** True when Enter on `target` activates it: a button, link or similar control. */
export const isActivatable = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'button, a[href], summary, select, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="switch"]',
  ) !== null;

export const isMacPlatform = (): boolean =>
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** A modal dialog or a popover is open: global shortcuts wait until it closes. */
export const dialogOpen = (): boolean =>
  document.querySelector('dialog[open], [role="dialog"]') !== null;

/**
 * Focuses the text field of the item shown full screen, else of the active board window. The
 * field is marked `data-primary-field`; when it is a button that opens the field (a note not
 * being edited), it is clicked. False when there is none.
 */
export const focusActiveField = (): boolean => {
  const root =
    document.querySelector('[data-item-fullscreen]') ??
    document.querySelector('[data-board-item][data-active]');
  const field = root?.querySelector<HTMLElement>('[data-primary-field]');
  if (!field) return false;
  if (isEditableTarget(field)) field.focus();
  else field.click();
  return true;
};

/** Takes the focus out of a text field, to the nearest focusable container (a chat), if any. */
export const leaveField = (field: HTMLElement): void => {
  const holder = field.parentElement?.closest<HTMLElement>('[tabindex]');
  if (holder) holder.focus({ preventScroll: true });
  else field.blur();
};
