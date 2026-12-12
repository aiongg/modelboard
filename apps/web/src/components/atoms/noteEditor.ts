// The sticky-note editor: CodeMirror with live Markdown preview. Loaded only through a dynamic
// import (`noteEditorLoader.ts`), so the editor stays out of the main bundle.
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdownKeymap, markdownLanguage, pasteURLAsLink } from '@codemirror/lang-markdown';
import { LanguageSupport } from '@codemirror/language';
import { EditorSelection, EditorState, Prec, Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { NOTE_TEXT_MAX } from '@modelboard/shared';
import { SCROLL_REGION_ATTR } from '../../lib/actions/panZoom.ts';
import { changedRange } from '../../lib/core/textChange.ts';
import { livePreview } from './liveMarkdown.ts';

/** Where the caret goes when the editor opens: an offset, kept at `clientY` on screen if given. */
export type NoteCaret = { offset: number; clientY: number | null } | 'end';

export interface NoteEditorOptions {
  text: string;
  caret: NoteCaret;
  placeholder: string;
  onChange: (text: string) => void;
  onBlur: () => void;
}

export interface NoteEditor {
  /** Shows text changed elsewhere, keeping the caret where it was in the text around it. */
  setText(text: string): void;
  destroy(): void;
}

/** Input that would make the note longer than `max` is cut to fit, as a textarea's maxlength does. */
export const maxLength = (max: number) =>
  EditorState.transactionFilter.of((tr) => {
    const length = tr.newDoc.length;
    if (!tr.docChanged || length <= max || length <= tr.startState.doc.length) return tr;
    if (tr.annotation(Transaction.remote)) return tr;
    const changes: { from: number; to: number; insert: string }[] = [];
    tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      changes.push({ from, to, insert: inserted.toString() });
    });
    const only = changes[0];
    const keep = only ? only.insert.length - (length - max) : -1;
    if (changes.length !== 1 || !only || keep < 0) return [];
    return {
      changes: { ...only, insert: only.insert.slice(0, keep) },
      selection: EditorSelection.cursor(only.from + keep),
      scrollIntoView: true,
      userEvent: tr.annotation(Transaction.userEvent) ?? 'input',
    };
  });

// Sizes, spacing and colours follow the rendered note (`NoteMarkdown`), so opening the editor
// moves the text as little as possible. Lines take padding, never margins: CodeMirror measures
// line heights without them.
const theme = EditorView.theme({
  '&': { height: '100%', color: 'inherit', fontSize: 'var(--text-md)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.6',
    overscrollBehavior: 'contain',
    touchAction: 'pan-y',
  },
  '.cm-content': {
    padding: 'var(--note-editor-padding, var(--space-4) 20px)',
    caretColor: 'var(--note-ink)',
    overflowWrap: 'anywhere',
  },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'inherit', opacity: '0.4' },
  '.cm-md-syntax': { opacity: '0.45' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strong': { fontWeight: '600' },
  '.cm-md-strike': { textDecoration: 'line-through' },
  '.cm-md-code': {
    padding: '1px 4px',
    borderRadius: '4px',
    background: 'var(--note-grip)',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.86em',
  },
  '.cm-md-link': {
    color: 'var(--color-accent)',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
  '.cm-md-h1, .cm-md-h2, .cm-md-h3, .cm-md-h4, .cm-md-h5, .cm-md-h6': {
    fontWeight: '600',
    lineHeight: '1.25',
    paddingTop: '0.25em',
  },
  '.cm-md-h1': { fontSize: '1.6em' },
  '.cm-md-h2': { fontSize: '1.35em' },
  '.cm-md-h3': { fontSize: '1.15em' },
  '.cm-md-h1, .cm-md-h2': {
    paddingBottom: '0.3em',
    borderBottom: '1px solid var(--note-grip-hover)',
  },
  '.cm-md-quote': {
    paddingLeft: '1em',
    borderLeft: '0.25em solid var(--note-grip-hover)',
    opacity: '0.75',
  },
  '.cm-md-li': { paddingLeft: 'calc(var(--md-list-depth) * 2em)' },
  '.cm-md-li-start + .cm-md-li-start': { paddingTop: '0.25em' },
  '.cm-md-quote.cm-md-li': { paddingLeft: 'calc(1em + var(--md-list-depth) * 2em)' },
  '.cm-md-marker': {
    display: 'inline-block',
    boxSizing: 'border-box',
    width: '2em',
    marginLeft: '-2em',
    paddingRight: '0.5em',
    textAlign: 'right',
  },
  '.cm-md-marker-bullet': { paddingRight: '0.6em' },
  '.cm-md-marker-task': { cursor: 'pointer', paddingRight: '0.4em' },
  '.cm-md-marker-task input': { margin: '0', pointerEvents: 'none', verticalAlign: 'middle' },
  '.cm-md-codeblock': {
    padding: '0 var(--space-4)',
    background: 'var(--note-grip)',
    fontFamily: 'var(--font-mono)',
    fontSize: 'var(--text-xs)',
    lineHeight: '1.45',
  },
  '.cm-md-codeblock-first': {
    borderTopLeftRadius: 'var(--radius-sm)',
    borderTopRightRadius: 'var(--radius-sm)',
  },
  '.cm-md-codeblock-last': {
    borderBottomLeftRadius: 'var(--radius-sm)',
    borderBottomRightRadius: 'var(--radius-sm)',
  },
  // A hidden fence is the code block's padding.
  '.cm-md-fence': { height: 'var(--space-3)', lineHeight: 'var(--space-3)', overflow: 'hidden' },
  '.cm-md-table-source': { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' },
  '.cm-md-table': { overflowX: 'auto', whiteSpace: 'normal' },
  '.cm-md-table table': { borderCollapse: 'collapse', fontSize: 'var(--text-sm)' },
  '.cm-md-table :is(th, td)': {
    padding: '6px 13px',
    border: '1px solid var(--note-grip-hover)',
    textAlign: 'left',
  },
  '.cm-md-table code': {
    padding: '1px 4px',
    borderRadius: '4px',
    background: 'var(--note-grip)',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.86em',
  },
  '.cm-md-table a': { color: 'var(--color-accent)' },
  '.cm-md-hr': {
    display: 'inline-block',
    width: '100%',
    verticalAlign: 'middle',
    borderTop: '2px solid var(--note-grip-hover)',
  },
  '.cm-md-image': { maxWidth: '100%', verticalAlign: 'bottom' },
});

/**
 * A note editor in `parent`, focused with the caret placed. Create it inside the input event
 * that asks for it, or mobile browsers won't open the keyboard.
 */
export const createNoteEditor = (parent: HTMLElement, options: NoteEditorOptions): NoteEditor => {
  const { text, caret } = options;
  const anchor = caret === 'end' ? text.length : Math.min(caret.offset, text.length);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      selection: { anchor },
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        // Markdown with GFM, without `markdown()`: that brings HTML, CSS and JavaScript support.
        new LanguageSupport(markdownLanguage),
        Prec.high(keymap.of(markdownKeymap)),
        pasteURLAsLink,
        livePreview,
        maxLength(NOTE_TEXT_MAX),
        EditorView.lineWrapping,
        placeholder(options.placeholder),
        EditorView.contentAttributes.of({
          'aria-label': 'Note text',
          'data-primary-field': '',
          spellcheck: 'true',
          autocorrect: 'on',
          autocapitalize: 'sentences',
        }),
        theme,
        EditorView.updateListener.of((update) => {
          const edited = update.transactions.some(
            (tr) => tr.docChanged && !tr.annotation(Transaction.remote),
          );
          if (edited) options.onChange(update.state.doc.toString());
          if (update.focusChanged && !update.view.hasFocus) options.onBlur();
        }),
        EditorView.domEventHandlers({
          // Ctrl/Cmd-click opens a link; a plain click edits it.
          mousedown(event) {
            if (!(event.ctrlKey || event.metaKey) || !(event.target instanceof Element)) {
              return false;
            }
            const href = event.target.closest('[data-href]')?.getAttribute('data-href');
            if (!href) return false;
            event.preventDefault();
            window.open(href, '_blank', 'noopener,noreferrer');
            return true;
          },
        }),
      ],
    }),
  });
  view.scrollDOM.setAttribute(SCROLL_REGION_ATTR, '');
  view.focus();

  // Keep the clicked line where it was on screen.
  const top = view.scrollDOM.getBoundingClientRect().top;
  const clientY = caret === 'end' ? null : caret.clientY;
  view.dispatch({
    effects:
      clientY === null
        ? EditorView.scrollIntoView(anchor, { y: 'nearest' })
        : EditorView.scrollIntoView(anchor, {
            y: 'start',
            // In screen pixels, like the rects CodeMirror compares it with.
            yMargin: Math.max(0, clientY - top - (view.defaultLineHeight * view.scaleY) / 2),
          }),
  });

  // An on-screen keyboard opening shrinks the editor: keep the caret in view.
  let height = view.scrollDOM.clientHeight;
  const resize = new ResizeObserver(() => {
    const next = view.scrollDOM.clientHeight;
    if (next < height && view.hasFocus) {
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
    }
    height = next;
  });
  resize.observe(view.scrollDOM);

  return {
    setText(next) {
      const current = view.state.doc.toString();
      if (current === next) return;
      // Not the user's edit: neither reported back nor undone by Ctrl-Z.
      view.dispatch({
        changes: changedRange(current, next),
        annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
      });
    },
    destroy() {
      resize.disconnect();
      view.destroy();
    },
  };
};
