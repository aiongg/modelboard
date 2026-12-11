import type { Attachment } from 'svelte/attachments';

/** A press on one of these belongs to it (or to the popover it is in). */
const CONTROLS = 'button, a, input, textarea, select, label, [role="dialog"], [role="menu"]';

/** On a control that is the window's title: a double-click that begins on it counts. */
const TITLE = '[data-window-title]';
/** On an editor the title opens when clicked; it closes without saving on `cancel`. */
const TITLE_EDITOR = '[data-title-editor]';

/**
 * Calls `onDoubleClick` for a double-click on the element or its title, not on another control
 * inside it. It judges what was pressed: a drag handle captures the pointer, which retargets the
 * `dblclick` to the handle.
 */
export const doubleClick =
  (onDoubleClick: () => void): Attachment<HTMLElement> =>
  (node) => {
    const pressed = (target: EventTarget | null, selector: string) => {
      const hit = target instanceof Element ? target.closest(selector) : null;
      return hit !== null && node.contains(hit);
    };
    /** What each of the last two presses was on. */
    let first = { title: false, control: false };
    let second = first;
    const onPointerDown = (event: PointerEvent) => {
      first = second;
      second = {
        title: pressed(event.target, TITLE),
        control: pressed(event.target, CONTROLS),
      };
    };
    // A title link has opened with the first click; the second must not open it again.
    const onClick = (event: MouseEvent) => {
      if (event.detail > 1 && pressed(event.target, TITLE)) event.preventDefault();
    };
    const onDblClick = (event: MouseEvent) => {
      // The canvas must not see it: by then the editor it hit may be gone from the document,
      // which would pass for a double-click on empty board.
      event.stopPropagation();
      if (first.title) {
        // The first click opened the editor; the second may have landed in it.
        node.querySelector(TITLE_EDITOR)?.dispatchEvent(new Event('cancel'));
      } else if (first.control || second.control) {
        return;
      }
      onDoubleClick();
    };
    node.addEventListener('pointerdown', onPointerDown, true);
    node.addEventListener('click', onClick);
    node.addEventListener('dblclick', onDblClick);
    return () => {
      node.removeEventListener('pointerdown', onPointerDown, true);
      node.removeEventListener('click', onClick);
      node.removeEventListener('dblclick', onDblClick);
    };
  };
