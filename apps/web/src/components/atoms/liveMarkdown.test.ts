import { markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import type { Decoration } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { buildLivePreview } from './liveMarkdown.ts';
import { maxLength } from './noteEditor.ts';

const stateFor = (doc: string, anchor: number, head = anchor) =>
  EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [markdownLanguage],
  });

interface Spec {
  widget?: object;
  class?: string;
  attributes?: Record<string, string>;
}

const specOf = (decoration: Decoration): Spec => decoration.spec as Spec;

/** What the reader sees: the text with replaced ranges as `[widget]` or dropped when hidden. */
const shown = (doc: string, anchor: number, head = anchor): string => {
  const decorations = buildLivePreview(stateFor(doc, anchor, head));
  let out = '';
  let at = 0;
  decorations.between(0, doc.length, (from, to, decoration) => {
    const { widget, class: className } = specOf(decoration);
    const replaces = widget !== undefined || className === undefined;
    if (from === to || !replaces || from < at) return;
    out += doc.slice(at, from);
    out += widget === undefined ? '' : `[${widget.constructor.name}]`;
    at = to;
  });
  return out + doc.slice(at);
};

describe('live preview', () => {
  it('hides inline syntax unless the selection is in the element', () => {
    const doc = 'a **bold** _it_ ~~gone~~ `code` b';
    expect(shown(doc, 0)).toBe('a bold it gone code b');
    expect(shown(doc, 5)).toBe('a **bold** it gone code b');
    // A caret right after the element counts as in it.
    expect(shown(doc, 10)).toBe('a **bold** it gone code b');
    expect(shown(doc, 30)).toBe('a bold it gone `code` b');
  });

  it('reveals every element a selection spans', () => {
    expect(shown('**a** b *c*', 0, 11)).toBe('**a** b *c*');
  });

  it('shows a heading mark only on its line', () => {
    const doc = '## Title\n\ntext';
    expect(shown(doc, doc.length)).toBe('Title\n\ntext');
    expect(shown(doc, 4)).toBe(doc);
  });

  it('shows a link as its text until the selection is in it', () => {
    const doc = 'see [docs](https://example.com "t") now';
    expect(shown(doc, 0)).toBe('see docs now');
    expect(shown(doc, 6)).toBe(doc);
  });

  it('hides quote marks on lines without the caret', () => {
    const doc = '> one\n> two\n\nx';
    expect(shown(doc, doc.length)).toBe('one\ntwo\n\nx');
    expect(shown(doc, 2)).toBe('> one\ntwo\n\nx');
  });

  it('draws list markers in the gutter, and the source when the caret is on them', () => {
    const doc = '- one\n  - [ ] two\n1. three';
    expect(shown(doc, 3)).toBe('[MarkerWidget]one\n[MarkerWidget]two\n[MarkerWidget]three');
    // A caret at the start of the item's text leaves the marker drawn.
    expect(shown(doc, 2)).toBe('[MarkerWidget]one\n[MarkerWidget]two\n[MarkerWidget]three');
    expect(shown(doc, 0)).toBe('- one\n[MarkerWidget]two\n[MarkerWidget]three');
  });

  it('hides fences and renders tables and rules outside the selection', () => {
    const doc = '```js\nx\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---\n\nend';
    expect(shown(doc, doc.length)).toBe('\nx\n\n\n[TableWidget]\n\n[RuleWidget]\n\nend');
    expect(shown(doc, 7)).toBe('```js\nx\n```\n\n[TableWidget]\n\n[RuleWidget]\n\nend');
    expect(shown(doc, 15)).toBe('\nx\n\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[RuleWidget]\n\nend');
  });

  it('nests list lines one indent deeper per level', () => {
    const decorations = buildLivePreview(stateFor('- a\n  - b\n    more', 0));
    const styles: string[] = [];
    decorations.between(0, 20, (_from, _to, decoration) => {
      const style = specOf(decoration).attributes?.['style'];
      if (style) styles.push(style);
    });
    expect(styles).toEqual(['--md-list-depth: 1', '--md-list-depth: 2', '--md-list-depth: 2']);
  });
});

describe('maxLength', () => {
  it('cuts input that would pass the limit, as a textarea does', () => {
    const state = EditorState.create({ doc: 'abc', extensions: [maxLength(5)] });
    const next = state.update({ changes: { from: 3, insert: 'defg' } }).state;
    expect(next.doc.toString()).toBe('abcde');
    expect(next.selection.main.head).toBe(5);
  });
});
