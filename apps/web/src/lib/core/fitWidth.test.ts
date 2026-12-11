import { describe, expect, it } from 'vitest';
import {
  fitViewerWidth,
  longestLineColumns,
  windowWidthForViewer,
  type CodeMeasure,
} from './fitWidth.ts';

const measure: CodeMeasure = { charWidth: 8, gutterWidth: 50, paddingWidth: 30, tabSize: 4 };
const base = { measure, maxColumns: 100, sidebarWidth: 0, dockMinWidth: 640 };

describe('longestLineColumns', () => {
  it('finds the longest line, with or without a final newline', () => {
    expect(longestLineColumns('ab\nabcd\nabc\n', 4)).toBe(4);
    expect(longestLineColumns('ab\nabcde', 4)).toBe(5);
    expect(longestLineColumns('', 4)).toBe(0);
  });

  it('advances tabs to the next tab stop', () => {
    expect(longestLineColumns('\tx', 4)).toBe(5);
    expect(longestLineColumns('ab\tx', 4)).toBe(5);
    expect(longestLineColumns('abcd\tx', 8)).toBe(9);
    expect(longestLineColumns('\t\tx', 2)).toBe(5);
  });

  it('ignores carriage returns and counts a surrogate pair once', () => {
    expect(longestLineColumns('abc\r\nd', 4)).toBe(3);
    expect(longestLineColumns('a😀', 4)).toBe(2);
  });
});

describe('fitViewerWidth', () => {
  it('adds gutter, padding and the characters', () => {
    expect(fitViewerWidth({ ...base, columns: 60 })).toBe(50 + 60 * 8 + 30);
  });

  it('caps the columns, and shows all of them with no limit', () => {
    expect(fitViewerWidth({ ...base, columns: 300 })).toBe(50 + 100 * 8 + 30);
    expect(fitViewerWidth({ ...base, columns: 300, maxColumns: null })).toBe(50 + 300 * 8 + 30);
  });

  it('adds the sidebar and keeps a docked sidebar docked', () => {
    expect(fitViewerWidth({ ...base, columns: 100, sidebarWidth: 240 })).toBe(240 + 880);
    expect(fitViewerWidth({ ...base, columns: 10, sidebarWidth: 240 })).toBe(640);
  });

  it('rounds up to whole pixels', () => {
    const odd = { ...measure, charWidth: 7.8 };
    expect(fitViewerWidth({ ...base, measure: odd, columns: 10 })).toBe(Math.ceil(50 + 78 + 30));
  });
});

describe('windowWidthForViewer', () => {
  it('keeps the frame around the viewer', () => {
    expect(windowWidthForViewer(902, 900, 700, 240, 10_000)).toBe(702);
  });

  it('stays within the window minimum and maximum', () => {
    expect(windowWidthForViewer(902, 900, 100, 240, 10_000)).toBe(240);
    expect(windowWidthForViewer(902, 900, 20_000, 240, 10_000)).toBe(10_000);
  });
});
