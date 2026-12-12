import type { Rect } from '@modelboard/shared';

/**
 * Windows in reading order: rows from top to bottom, each from left to right. A window joins
 * the current row while its top is above the middle of the row's first window.
 */
export const readingOrder = <W extends Rect>(windows: Iterable<W>): W[] => {
  const byTop = [...windows].sort((a, b) => a.y - b.y || a.x - b.x);
  const ordered: W[] = [];
  let row: W[] = [];
  let rowMiddle = Number.NEGATIVE_INFINITY;
  for (const w of byTop) {
    if (w.y >= rowMiddle) {
      ordered.push(...row.sort((a, b) => a.x - b.x));
      row = [];
      rowMiddle = w.y + w.height / 2;
    }
    row.push(w);
  }
  ordered.push(...row.sort((a, b) => a.x - b.x));
  return ordered;
};

/**
 * The window `step` places after `currentId` in reading order, wrapping around. With no
 * current window, the first one going forward and the last going back.
 */
export const stepWindow = <W extends Rect & { readonly id: string }>(
  windows: Iterable<W>,
  currentId: string | null,
  step: 1 | -1,
): W | null => {
  const ordered = readingOrder(windows);
  if (ordered.length === 0) return null;
  const at = ordered.findIndex((w) => w.id === currentId);
  const next = at === -1 ? (step === 1 ? 0 : ordered.length - 1) : at + step;
  return ordered[(next + ordered.length) % ordered.length] ?? null;
};

/** The highest z among `windows`; 0 when there are none. */
export const topZ = (windows: readonly { readonly z: number }[]): number =>
  windows.length === 0 ? 0 : Math.max(...windows.map((w) => w.z));

/** Whether window `id` is in front of every other window, none sharing its z. */
export const aloneInFront = (
  windows: readonly { readonly id: string; readonly z: number }[],
  id: string,
): boolean => {
  const top = topZ(windows);
  return windows.every((w) => (w.id === id ? w.z === top : w.z < top));
};
