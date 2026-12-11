import type { FileSelection } from '@modelboard/shared';

/**
 * The whole lines a text selection covers. A selection that ends at the start of a later line
 * (a triple-click, a drag to the line's end) does not include that line.
 */
export const selectedLines = (
  startLine: number,
  endLine: number,
  endColumn: number,
): FileSelection => ({
  from: startLine,
  to: endColumn === 0 && endLine > startLine ? endLine - 1 : endLine,
});

/**
 * The selection after a line number is pressed or tapped. With none, it picks that line; tapping
 * the only picked line drops it; otherwise it grows to include the line, or, inside a longer
 * pick, narrows to that line.
 */
export const pickLine = (current: FileSelection | null, line: number): FileSelection | null => {
  if (current === null) return { from: line, to: line };
  if (current.from === line && current.to === line) return null;
  if (line < current.from) return { from: line, to: current.to };
  if (line > current.to) return { from: current.from, to: line };
  return { from: line, to: line };
};

export const sameSelection = (a: FileSelection | null, b: FileSelection | null): boolean =>
  a === b || (a !== null && b !== null && a.from === b.from && a.to === b.to);
