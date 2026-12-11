/**
 * Where a caret placed in a note's rendered text sits in its Markdown source.
 *
 * `texts` are the rendered text nodes in document order and the caret is `offset` characters into
 * `texts[index]`. Rendered text is mostly verbatim source with the syntax removed, so each node is
 * looked up in the source after the previous one, starting at `start` (where the rendered part of
 * the source begins). A node that isn't found (an entity, an escaped character) is skipped.
 */
export const sourceOffset = (
  source: string,
  start: number,
  texts: readonly string[],
  index: number,
  offset: number,
): number => {
  let at = start;
  for (let i = 0; i < index; i += 1) {
    const text = texts[i] ?? '';
    if (text.trim() === '') continue;
    const found = source.indexOf(text, at);
    if (found >= 0) at = found + text.length;
  }
  const text = texts[index] ?? '';
  const found = source.indexOf(text, at);
  if (found >= 0) return found + Math.min(offset, text.length);
  // Find the text before the caret instead, which may still be verbatim.
  const before = text.slice(0, offset).trimStart();
  if (before !== '') {
    const partial = source.indexOf(before, at);
    if (partial >= 0) return partial + before.length;
  }
  return Math.min(at, source.length);
};
