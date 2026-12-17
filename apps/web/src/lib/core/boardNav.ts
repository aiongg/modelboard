/** Columns of the board's grid of slots. */
export const BOARD_COLUMNS = 4;

export type BoardDirection = 'left' | 'right' | 'up' | 'down';

const rowOf = (index: number) => Math.floor(index / BOARD_COLUMNS);
const columnOf = (index: number) => index % BOARD_COLUMNS;

/**
 * The filled slot next to `from` in `direction`: left and right go by board order (across
 * rows); up and down go to the nearest row that has a filled slot, to its slot nearest in
 * column. Null at the edge.
 */
export const neighbourSlot = (
  filled: readonly number[],
  from: number,
  direction: BoardDirection,
): number | null => {
  const others = [...new Set(filled)].filter((i) => i !== from).sort((a, b) => a - b);
  if (direction === 'right') return others.find((i) => i > from) ?? null;
  if (direction === 'left') return others.findLast((i) => i < from) ?? null;
  const row = rowOf(from);
  const beyond = others.filter((i) => (direction === 'down' ? rowOf(i) > row : rowOf(i) < row));
  if (beyond.length === 0) return null;
  const nearestRow = direction === 'down' ? rowOf(beyond[0] ?? 0) : rowOf(beyond.at(-1) ?? 0);
  const column = columnOf(from);
  const inRow = beyond.filter((i) => rowOf(i) === nearestRow);
  return inRow.reduce((best, i) =>
    Math.abs(columnOf(i) - column) < Math.abs(columnOf(best) - column) ? i : best,
  );
};

/**
 * How the task view moves from slot `from` to slot `to`: along the row when both are in it
 * (`next`: the view leaves to the left), else up or down (`down`: the new view comes from
 * below).
 */
export type StripMove = 'next' | 'previous' | 'down' | 'up';

export const stripMove = (from: number, to: number): StripMove => {
  if (rowOf(from) === rowOf(to)) return to > from ? 'next' : 'previous';
  return to > from ? 'down' : 'up';
};
