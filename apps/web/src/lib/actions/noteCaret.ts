import { sourceOffset } from '../core/noteCaret.ts';

const caretAt = (x: number, y: number): { node: Node; offset: number } | null => {
  if ('caretPositionFromPoint' in document) {
    const position = document.caretPositionFromPoint(x, y);
    return position && { node: position.offsetNode, offset: position.offset };
  }
  // Safari before 26 has only this one.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const range = (document as Document).caretRangeFromPoint(x, y);
  return range && { node: range.startContainer, offset: range.startOffset };
};

/**
 * The offset in `source` under the point (x, y) of `container`, which shows `source` from `start`
 * rendered; null when the point is not on its text.
 */
export const sourceOffsetAtPoint = (
  container: HTMLElement,
  x: number,
  y: number,
  source: string,
  start: number,
): number | null => {
  const caret = caretAt(x, y);
  if (!(caret?.node instanceof Text) || !container.contains(caret.node)) return null;
  const texts: string[] = [];
  let index = -1;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node === caret.node) index = texts.length;
    texts.push(node.nodeValue ?? '');
  }
  return index < 0 ? null : sourceOffset(source, start, texts, index, caret.offset);
};
