import type { Attachment } from 'svelte/attachments';

/** A press on one of these belongs to it (or to the popover it is in). */
const CONTROLS = 'button, a, input, textarea, select, label, [role="dialog"], [role="menu"]';

/**
 * Calls `onDoubleClick` for a double-click on the element itself, not on a control inside it.
 * It judges what was pressed: a drag handle captures the pointer, which retargets the
 * `dblclick` to the handle.
 */
export const doubleClick =
  (onDoubleClick: () => void): Attachment<HTMLElement> =>
  (node) => {
    /** Whether each of the last two presses was on a control. */
    let onControl = [false, false];
    const onPointerDown = (event: PointerEvent) => {
      const hit = event.target instanceof Element ? event.target.closest(CONTROLS) : null;
      onControl = [onControl[1] ?? false, hit !== null && node.contains(hit)];
    };
    const onDblClick = () => {
      if (!onControl.some(Boolean)) onDoubleClick();
    };
    node.addEventListener('pointerdown', onPointerDown, true);
    node.addEventListener('dblclick', onDblClick);
    return () => {
      node.removeEventListener('pointerdown', onPointerDown, true);
      node.removeEventListener('dblclick', onDblClick);
    };
  };
