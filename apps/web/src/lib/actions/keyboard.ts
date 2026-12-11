/** True when keystrokes on `target` belong to text editing, so board shortcuts must not fire. */
export const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable]') !== null);

export const hasCommandModifier = (event: KeyboardEvent): boolean =>
  event.ctrlKey || event.metaKey || event.altKey;

/** A dialog, popover or menu is open, so board keys are not meant for the board. */
export const isOverlayOpen = (): boolean =>
  document.querySelector('dialog[open], [role="dialog"], [role="menu"]') !== null;
