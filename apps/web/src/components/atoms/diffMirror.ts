// CodeMirror's unified merge view for diff windows. Loaded only through a dynamic import, like
// `codeMirror.ts`, whose theme, highlighting and languages it shares.
import { unifiedMergeView } from '@codemirror/merge';
import { syntaxHighlighting } from '@codemirror/language';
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
import { SCROLL_REGION_ATTR } from '../../lib/actions/panZoom.ts';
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

export interface DiffViewer {
  destroy(): void;
}

/** A read-only unified diff of `original` against `modified`, with unchanged stretches collapsed. */
export const createDiffViewer = (
  parent: HTMLElement,
  original: string,
  modified: string,
  language: FileLanguage | null,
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
  view.scrollDOM.setAttribute(SCROLL_REGION_ATTR, '');
  let gone = false;
  if (language !== null) {
    void loadLanguage(language).then((extension) => {
      if (!gone) view.dispatch({ effects: languageSlot.reconfigure(extension) });
    });
  }
  return {
    destroy() {
      gone = true;
      view.destroy();
    },
  };
};
