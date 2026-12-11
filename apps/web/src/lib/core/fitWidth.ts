/** What the code editor reports about itself, in CSS pixels. */
export interface CodeMeasure {
  /** Width of one character of the editor's monospace font. */
  readonly charWidth: number;
  /** Width of the line-number and fold gutters. */
  readonly gutterWidth: number;
  /** Space left of the text, right of the text and for the vertical scrollbar. */
  readonly paddingWidth: number;
  readonly tabSize: number;
}

/** The longest line of `text` in columns; a tab advances to the next multiple of `tabSize`. */
export const longestLineColumns = (text: string, tabSize: number): number => {
  const tab = Math.max(1, tabSize);
  let longest = 0;
  let column = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    if (char === 10) {
      longest = Math.max(longest, column);
      column = 0;
    } else if (char === 9) {
      column += tab - (column % tab);
    } else if (char !== 13) {
      // The second half of a surrogate pair adds no column.
      if (char < 0xdc00 || char > 0xdfff) column++;
    }
  }
  return Math.max(longest, column);
};

export interface FitInput {
  readonly measure: CodeMeasure;
  /** The longest line, in columns. */
  readonly columns: number;
  /** The most columns to make room for; null for no limit. */
  readonly maxColumns: number | null;
  /** The docked sidebar's width, 0 when it is closed. */
  readonly sidebarWidth: number;
  /** A viewer narrower than this shows its sidebar as a drawer; used while the sidebar is docked. */
  readonly dockMinWidth: number;
}

/** The viewer width that shows the code (up to `maxColumns` of it) beside the sidebar. */
export const fitViewerWidth = ({
  measure,
  columns,
  maxColumns,
  sidebarWidth,
  dockMinWidth,
}: FitInput): number => {
  const shown = maxColumns === null ? columns : Math.min(columns, maxColumns);
  const needed =
    sidebarWidth + measure.gutterWidth + shown * measure.charWidth + measure.paddingWidth;
  // Below the dock width the sidebar would turn into a drawer and the code would get all of it.
  return Math.ceil(sidebarWidth > 0 ? Math.max(needed, dockMinWidth) : needed);
};

/**
 * The window width that makes a viewer `target` wide, given that it is `viewer` wide in a
 * window `windowWidth` wide, kept between `min` and `max`.
 */
export const windowWidthForViewer = (
  windowWidth: number,
  viewer: number,
  target: number,
  min: number,
  max: number,
): number => Math.min(max, Math.max(min, windowWidth + target - viewer));
