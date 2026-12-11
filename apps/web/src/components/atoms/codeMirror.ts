// CodeMirror for the file viewer. Loaded only through a dynamic import, so the editor stays out
// of the main bundle; each language loads on first use.
import {
  codeFolding,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
} from '@codemirror/language';
import { highlightSelectionMatches } from '@codemirror/search';
import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  MatchDecorator,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import type { FileLanguage, FileSelection } from '@modelboard/shared';
import { selectedLines } from '../../lib/core/fileSelection.ts';
import { queryPattern } from '../../lib/core/textSearch.ts';
import { SCROLL_REGION_ATTR } from '../../lib/actions/panZoom.ts';
import { changedRange } from '../../lib/core/textChange.ts';
import type { CodeMeasure } from '../../lib/core/fitWidth.ts';

const legacy = (parser: StreamParser<unknown>): Extension => StreamLanguage.define(parser);

export const loadLanguage = async (language: FileLanguage): Promise<Extension> => {
  switch (language) {
    case 'typescript':
    case 'tsx':
    case 'javascript':
    case 'jsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({
        typescript: language === 'typescript' || language === 'tsx',
        jsx: language === 'tsx' || language === 'jsx',
      });
    }
    case 'svelte':
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust();
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'markdown':
      // Not `markdown()`: it pulls in HTML, CSS and JavaScript support, which the note editor,
      // sharing this module, would then load too.
      return new LanguageSupport((await import('@codemirror/lang-markdown')).markdownLanguage);
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'css':
      return (await import('@codemirror/lang-css')).css();
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql();
    case 'java':
      return (await import('@codemirror/lang-java')).java();
    case 'toml':
      return legacy((await import('@codemirror/legacy-modes/mode/toml')).toml);
    case 'shell':
      return legacy((await import('@codemirror/legacy-modes/mode/shell')).shell);
    case 'kotlin':
      return legacy((await import('@codemirror/legacy-modes/mode/clike')).kotlin);
    case 'swift':
      return legacy((await import('@codemirror/legacy-modes/mode/swift')).swift);
    case 'dockerfile':
      return legacy((await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile);
  }
};

// Colours come from the app's tokens, so light and dark follow the app.
export const theme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--color-ink)',
    backgroundColor: 'var(--color-surface)',
    fontSize: 'var(--text-sm)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.55',
    overscrollBehavior: 'contain',
  },
  '.cm-content': { caretColor: 'transparent', padding: 'var(--space-2) 0' },
  '.cm-gutters': {
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-ink-muted)',
    border: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 var(--space-2) 0 var(--space-3)' },
  '.cm-foldGutter .cm-gutterElement': { padding: '0 var(--space-1)', cursor: 'pointer' },
  '.cm-target-line': { backgroundColor: 'var(--color-accent-soft)' },
  '.cm-picked-line': {
    backgroundColor: 'var(--color-accent-soft)',
    boxShadow: 'inset 3px 0 0 var(--color-accent)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--color-accent-soft) !important',
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--color-warning-soft)',
    outline: '1px solid var(--color-warning)',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--color-accent-soft)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--color-surface-active)',
    border: 'none',
    color: 'var(--color-ink-muted)',
  },
});

export const highlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword],
    color: 'var(--syntax-keyword)',
  },
  { tag: [t.string, t.special(t.string), t.regexp, t.url], color: 'var(--syntax-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syntax-number)' },
  { tag: [t.comment, t.meta], color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--syntax-type)' },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    color: 'var(--syntax-function)',
  },
  { tag: [t.propertyName, t.attributeName, t.labelName], color: 'var(--syntax-property)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--syntax-tag)' },
  { tag: t.heading, color: 'var(--syntax-heading)', fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.link, textDecoration: 'underline' },
  { tag: t.invalid, color: 'var(--color-danger)' },
]);

const setTargetLine = StateEffect.define<number | null>();

/** The highlighted line, kept on its line as the text around it changes. */
const targetLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(lines, tr) {
    let next = lines.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setTargetLine)) continue;
      const number = effect.value;
      next =
        number === null || number > tr.state.doc.lines
          ? Decoration.none
          : Decoration.set(
              Decoration.line({ class: 'cm-target-line' }).range(tr.state.doc.line(number).from),
            );
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const setPickedLines = StateEffect.define<FileSelection | null>();

/** The lines picked for an agent, kept on their lines as the text around them changes. */
const pickedLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(lines, tr) {
    let next = lines.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setPickedLines)) continue;
      const picked = effect.value;
      const doc = tr.state.doc;
      next =
        picked === null || picked.from > doc.lines
          ? Decoration.none
          : Decoration.set(
              Array.from({ length: Math.min(picked.to, doc.lines) - picked.from + 1 }, (_, i) =>
                Decoration.line({ class: 'cm-picked-line' }).range(doc.line(picked.from + i).from),
              ),
            );
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Marks every place the search box's text appears, in the lines on screen. */
const queryMarks = (pattern: RegExp): Extension => {
  const decorator = new MatchDecorator({
    regexp: pattern,
    decoration: Decoration.mark({ class: 'cm-searchMatch' }),
  });
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = decorator.createDeco(view);
      }
      update(update: ViewUpdate) {
        this.decorations = decorator.updateDeco(update, this.decorations);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
};

/** What the viewer reports about the user's picks. */
export interface CodeViewerEvents {
  /** The text selection changed by the user: the whole lines it covers, null for a caret. */
  onSelect(selection: FileSelection | null): void;
  /** A line number was pressed or tapped. */
  onPickLine(line: number, extend: boolean): void;
}

export interface CodeViewer {
  /** Shows the picked lines as highlighted; null clears them. */
  showSelection(selection: FileSelection | null): void;
  /** Drops the text selection without reporting it. */
  collapseSelection(): void;
  /** Shows new text, keeping the scroll position. */
  setText(text: string): void;
  setLanguage(language: FileLanguage | null): void;
  /** Highlights the 1-based line and scrolls it to the middle; null clears the highlight. */
  showLine(line: number | null): void;
  /** Marks where `query` appears (as typed); `''` clears the marks. */
  showMatches(query: string, caseSensitive: boolean): void;
  /** The editor's character width, gutter and padding, or null while it is not laid out. */
  measure(): CodeMeasure | null;
  destroy(): void;
}

/**
 * A read-only code view in `parent`: line numbers, folding, marks for a search, no wrapping;
 * plain text until `setLanguage`. Searching is the file window's sidebar's job.
 */
export const createCodeViewer = (
  parent: HTMLElement,
  text: string,
  events: CodeViewerEvents,
): CodeViewer => {
  const languageSlot = new Compartment();
  const matchesSlot = new Compartment();
  let languageRequest = 0;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        EditorState.readOnly.of(true),
        // Focusable for selection and keyboard, without a phone's on-screen keyboard.
        EditorView.contentAttributes.of({ inputmode: 'none', 'aria-label': 'File content' }),
        lineNumbers({
          domEventHandlers: {
            mousedown: (view, line, event) => {
              events.onPickLine(
                view.state.doc.lineAt(line.from).number,
                (event as MouseEvent).shiftKey,
              );
              return true;
            },
          },
        }),
        EditorView.updateListener.of((update) => {
          if (!update.selectionSet || update.docChanged) return;
          if (!update.transactions.some((tr) => tr.isUserEvent('select'))) return;
          const { from, to } = update.state.selection.main;
          if (from === to) {
            events.onSelect(null);
            return;
          }
          const doc = update.state.doc;
          const first = doc.lineAt(from);
          const last = doc.lineAt(to);
          events.onSelect(selectedLines(first.number, last.number, to - last.from));
        }),
        codeFolding(),
        foldGutter(),
        highlightSpecialChars(),
        drawSelection(),
        highlightSelectionMatches(),
        keymap.of(foldKeymap),
        syntaxHighlighting(highlight),
        theme,
        targetLine,
        pickedLines,
        languageSlot.of([]),
        matchesSlot.of([]),
      ],
    }),
  });
  view.scrollDOM.setAttribute(SCROLL_REGION_ATTR, '');

  const setLanguage = (next: FileLanguage | null): void => {
    const request = ++languageRequest;
    if (next === null) {
      view.dispatch({ effects: languageSlot.reconfigure([]) });
      return;
    }
    void loadLanguage(next).then((extension) => {
      if (request === languageRequest) {
        view.dispatch({ effects: languageSlot.reconfigure(extension) });
      }
    });
  };

  return {
    showSelection(selection) {
      view.dispatch({ effects: setPickedLines.of(selection) });
    },
    collapseSelection() {
      const { head } = view.state.selection.main;
      view.dispatch({ selection: { anchor: head } });
    },
    setText(next) {
      const current = view.state.doc.toString();
      if (current === next) return;
      view.dispatch({
        changes: changedRange(current, next),
        effects: view.scrollSnapshot(),
      });
    },
    setLanguage,
    showLine(line) {
      const effects: StateEffect<unknown>[] = [setTargetLine.of(line)];
      if (line !== null && line <= view.state.doc.lines) {
        effects.push(EditorView.scrollIntoView(view.state.doc.line(line).from, { y: 'center' }));
      }
      view.dispatch({ effects });
    },
    showMatches(query, caseSensitive) {
      const pattern = queryPattern(query, caseSensitive);
      view.dispatch({ effects: matchesSlot.reconfigure(pattern ? queryMarks(pattern) : []) });
    },
    measure() {
      const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters');
      const content = view.contentDOM;
      if (!gutters || view.dom.offsetWidth === 0) return null;
      const line = content.querySelector<HTMLElement>('.cm-line');
      const style = line ? getComputedStyle(line) : null;
      const linePadding = style
        ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) || 0
        : 0;
      const scrollbar = view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth;
      return {
        charWidth: view.defaultCharacterWidth,
        gutterWidth: gutters.offsetWidth,
        // A little room for the caret's column at the end of the longest line.
        paddingWidth: linePadding + scrollbar + 2,
        tabSize: view.state.tabSize,
      };
    },
    destroy() {
      view.destroy();
    },
  };
};
