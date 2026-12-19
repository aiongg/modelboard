// CodeMirror's unified merge view for diff windows. Loaded only through a dynamic import, like
// `codeMirror.ts`, whose theme, highlighting and languages it shares.
import { syntaxHighlighting } from '@codemirror/language';
import { getChunks, getOriginalDoc, unifiedMergeView } from '@codemirror/merge';
import { search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import type { FileLanguage } from '@modelboard/shared';
import { highlight, loadLanguage, theme } from './codeMirror.ts';

/** Changed lines take the app's colours, in light and dark. */
const diffTheme = Prec.high(
  EditorView.theme({
    '.cm-changedLine, .cm-insertedLine': { backgroundColor: 'var(--color-success-soft)' },
    '.cm-deletedChunk': {
      backgroundColor: 'var(--color-danger-soft)',
      paddingLeft: '0',
      '& .cm-deletedLine, & .cm-line': { backgroundColor: 'transparent' },
    },
    '.cm-changedText, .cm-deletedText, .cm-insertedText': { background: 'none' },
    '.cm-insertedLine .cm-changedText, .cm-changedLine .cm-changedText': {
      backgroundColor: 'var(--color-success-soft)',
    },
    '.cm-deletedChunk .cm-deletedText': { backgroundColor: 'var(--color-danger-soft)' },
    '.cm-changeGutter': { width: '3px' },
    '.cm-collapsedLines': {
      color: 'var(--color-ink-muted)',
      backgroundColor: 'var(--color-surface-hover)',
      cursor: 'pointer',
    },
  }),
);

/** Whole lines of one side of the diff that the reader selected. */
export interface DiffSelection {
  readonly side: 'old' | 'new';
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

/** How long a selection must hold still before it is reported. */
const SELECT_DELAY_MS = 200;

/**
 * The selected lines: of the new file when the editor's selection covers any, of the old file when
 * the page's selection lies in one deleted chunk (its lines are widgets, not document text).
 */
const selectedLines = (view: EditorView): DiffSelection | null => {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    const element = (node: Node): Element | null =>
      node instanceof Element ? node : node.parentElement;
    const chunk = element(range.startContainer)?.closest('.cm-deletedChunk') ?? null;
    if (
      chunk &&
      view.dom.contains(chunk) &&
      chunk === element(range.endContainer)?.closest('.cm-deletedChunk')
    ) {
      const at = view.posAtDOM(chunk);
      const found = getChunks(view.state)?.chunks.find((c) => c.fromB === at);
      const lines = [...chunk.querySelectorAll('.cm-deletedLine')];
      const picked = lines.flatMap((line, index) => (range.intersectsNode(line) ? [index] : []));
      if (!found || picked.length === 0) return null;
      const first = picked[0] ?? 0;
      const last = picked.at(-1) ?? first;
      const base = getOriginalDoc(view.state).lineAt(found.fromA).number;
      return {
        side: 'old',
        from: base + first,
        to: base + last,
        text: lines
          .slice(first, last + 1)
          .map((line) => line.textContent)
          .join('\n'),
      };
    }
  }
  const { from, to } = view.state.selection.main;
  if (from === to) return null;
  const doc = view.state.doc;
  const first = doc.lineAt(from);
  // A selection that ends at the start of a line does not include that line.
  const last = doc.lineAt(to > from && doc.lineAt(to).from === to ? to - 1 : to);
  return {
    side: 'new',
    from: first.number,
    to: last.number,
    text: doc.sliceString(first.from, last.to),
  };
};

export interface DiffViewer {
  destroy(): void;
}

/** A read-only unified diff of `original` against `modified`, with unchanged stretches collapsed. */
export const createDiffViewer = (
  parent: HTMLElement,
  original: string,
  modified: string,
  language: FileLanguage | null,
  onSelect?: (selection: DiffSelection | null) => void,
): DiffViewer => {
  const languageSlot = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: modified,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.contentAttributes.of({ inputmode: 'none', 'aria-label': 'File changes' }),
        lineNumbers(),
        highlightSpecialChars(),
        drawSelection(),
        search({ top: true }),
        keymap.of(searchKeymap),
        syntaxHighlighting(highlight),
        theme,
        unifiedMergeView({
          original,
          mergeControls: false,
          gutter: true,
          highlightChanges: true,
          collapseUnchanged: { margin: 3, minSize: 4 },
        }),
        diffTheme,
        languageSlot.of([]),
      ],
    }),
  });
  let gone = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reported: DiffSelection | null = null;
  const report = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (gone) return;
      const next = selectedLines(view);
      const same =
        next === reported ||
        (next !== null &&
          reported !== null &&
          next.side === reported.side &&
          next.from === reported.from &&
          next.to === reported.to);
      if (same) return;
      reported = next;
      onSelect?.(next);
    }, SELECT_DELAY_MS);
  };
  if (onSelect) document.addEventListener('selectionchange', report);
  if (language !== null) {
    void loadLanguage(language).then((extension) => {
      if (!gone) view.dispatch({ effects: languageSlot.reconfigure(extension) });
    });
  }
  return {
    destroy() {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener('selectionchange', report);
      view.destroy();
    },
  };
};
