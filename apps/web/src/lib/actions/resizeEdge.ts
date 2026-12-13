import type { Attachment } from 'svelte/attachments';

export interface ResizeEdgeOptions {
  /** The width when a press begins. */
  readonly width: () => number;
  /** The width the drag has reached, in the CSS pixels of the edge's parent. */
  readonly onResize: (width: number) => void;
  /** The press ended; `resized` once it moved. */
  readonly onEnd: (resized: boolean) => void;
  /** Which edge of the panel the element is; a left edge grows the panel when dragged left. */
  readonly side?: 'right' | 'left';
}

/** Dragging the element, an edge of a panel, resizes the panel. */
export const resizeEdge =
  ({ width, onResize, onEnd, side = 'right' }: ResizeEdgeOptions): Attachment<HTMLElement> =>
  (node) => {
    let start: { x: number; width: number; scale: number } | null = null;
    let moved = false;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      const box = node.parentElement;
      // The board may be zoomed: screen pixels per CSS pixel.
      const scale = box ? box.getBoundingClientRect().width / box.offsetWidth || 1 : 1;
      start = { x: event.clientX, width: width(), scale };
      moved = false;
    };
    const onMove = (event: PointerEvent) => {
      if (!start) return;
      moved = true;
      const dx = (event.clientX - start.x) / start.scale;
      onResize(start.width + (side === 'right' ? dx : -dx));
    };
    const onUp = () => {
      if (!start) return;
      start = null;
      onEnd(moved);
    };
    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
    };
  };
