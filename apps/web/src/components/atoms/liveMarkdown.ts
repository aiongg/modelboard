// Live preview for Markdown in CodeMirror: the text keeps its Markdown source, and decorations
// format it, hiding the syntax of every element the selection is not in. Loaded only with the
// note editor (a dynamic import).
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
  Compartment,
  StateEffect,
  StateField,
  type EditorSelection,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import DOMPurify from 'dompurify';
import { Marked } from 'marked';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** Rebuilds the decorations; sent once an input method has finished composing. */
const refreshLivePreview = StateEffect.define();

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// As the read view renders: raw HTML is shown as text.
const marked = new Marked({ gfm: true, renderer: { html: ({ text }) => escapeHtml(text) } });

const renderMarkdown = (source: string): string =>
  DOMPurify.sanitize(marked.parse(source, { async: false }), { USE_PROFILES: { html: true } });

/** The bullet, number or task box in front of a list item's text, in the indent's gutter. */
class MarkerWidget extends WidgetType {
  constructor(
    readonly kind: 'bullet' | 'number' | 'task',
    readonly label: string,
    readonly checked: boolean,
  ) {
    super();
  }

  override eq(other: MarkerWidget): boolean {
    return other.kind === this.kind && other.label === this.label && other.checked === this.checked;
  }

  toDOM(view: EditorView): HTMLElement {
    const marker = document.createElement('span');
    marker.className = `cm-md-marker cm-md-marker-${this.kind}`;
    if (this.kind !== 'task') {
      marker.textContent = this.label;
      return marker;
    }
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.tabIndex = -1;
    marker.append(box);
    marker.setAttribute('role', 'checkbox');
    marker.setAttribute('aria-checked', String(this.checked));
    // The box itself never takes focus, so the editor keeps it and the keyboard stays open.
    marker.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    marker.addEventListener('click', (event) => {
      event.preventDefault();
      toggleTask(view, view.posAtDOM(marker));
    });
    return marker;
  }

  override ignoreEvent(event: Event): boolean {
    // A task box handles its own presses; a bullet or number places the caret.
    return this.kind === 'task' && event.type !== 'keydown';
  }
}

/** Ticks or clears the task box of the list item that starts at `pos`. */
export const toggleTask = (view: EditorView, pos: number): void => {
  const line = view.state.doc.lineAt(pos);
  const match = /\[([ xX])\]/.exec(line.text.slice(pos - line.from));
  if (!match?.[1]) return;
  const at = pos + match.index + 1;
  view.dispatch({
    changes: { from: at, to: at + 1, insert: match[1] === ' ' ? 'x' : ' ' },
    userEvent: 'input.toggle',
  });
};

class RuleWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const rule = document.createElement('span');
    rule.className = 'cm-md-hr';
    return rule;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly alt: string,
  ) {
    super();
  }

  override eq(other: ImageWidget): boolean {
    return other.url === this.url && other.alt === this.alt;
  }

  toDOM(view: EditorView): HTMLElement {
    const image = document.createElement('img');
    image.className = 'cm-md-image';
    image.alt = this.alt;
    image.src = this.url;
    image.addEventListener('load', () => {
      view.requestMeasure();
    });
    return image;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

class TableWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return other.source === this.source;
  }

  toDOM(): HTMLElement {
    const table = document.createElement('div');
    table.className = 'cm-md-table';
    table.innerHTML = renderMarkdown(this.source);
    return table;
  }

  override ignoreEvent(): boolean {
    // A press places the caret in the table, which shows its source.
    return false;
  }
}

const hidden = Decoration.replace({});
const rule = Decoration.replace({ widget: new RuleWidget() });
const syntax = Decoration.mark({ class: 'cm-md-syntax' });
const MARK_CLASSES: Record<string, string> = {
  Emphasis: 'cm-md-em',
  StrongEmphasis: 'cm-md-strong',
  Strikethrough: 'cm-md-strike',
  InlineCode: 'cm-md-code',
};
const MARK_NODES = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark']);

interface Replacement {
  from: number;
  to: number;
  decoration: Decoration;
  /** A widget stands in for the text; otherwise the text is just hidden. */
  widget: boolean;
}

interface ListLine {
  depth: number;
  /** Characters from the start of the item's first line to its text. */
  indent: number;
  /** The marker before the text, on the item's first line. */
  marker: { from: number; to: number; widget: MarkerWidget } | null;
}

const isSpace = (char: string): boolean => char === ' ' || char === '\t';

/**
 * Replacements may not overlap: hidden text next to a widget gives way to it, and overlapping
 * hidden text merges.
 */
const withoutOverlaps = (replacements: Replacement[]): Replacement[] => {
  const sorted = replacements.sort((a, b) => a.from - b.from || b.to - a.to);
  const kept: Replacement[] = [];
  for (const next of sorted) {
    const last = kept.at(-1);
    if (!last || next.from >= last.to) {
      if (next.from < next.to) kept.push(next);
      continue;
    }
    if (!last.widget && !next.widget) {
      last.to = Math.max(last.to, next.to);
    } else if (!last.widget) {
      last.to = next.from;
      if (last.from >= last.to) kept.pop();
      kept.push(next);
    } else if (!next.widget && next.to > last.to) {
      kept.push({ ...next, from: last.to });
    }
  }
  return kept;
};

/** The decorations for `state`: formatting, with the syntax hidden outside the selection. */
export const buildLivePreview = (state: EditorState): DecorationSet => {
  const { doc, selection } = state;
  const tree = ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state);
  const ranges: EditorSelection['ranges'] = selection.ranges;
  /** The selection touches [from, to], ends included: the element shows its syntax. */
  const touches = (from: number, to: number): boolean =>
    ranges.some((range) => range.from <= to && range.to >= from);
  /** The selection is in [from, to): a caret right after a list marker leaves it rendered. */
  const within = (from: number, to: number): boolean =>
    ranges.some((range) => range.from < to && range.to >= from);

  const marks: Range<Decoration>[] = [];
  const replacements: Replacement[] = [];
  const lineClasses = new Map<number, string[]>();
  const listLines = new Map<number, ListLine>();

  const hide = (from: number, to: number) => {
    replacements.push({ from, to, decoration: hidden, widget: false });
  };
  const replace = (from: number, to: number, decoration: Decoration) => {
    replacements.push({ from, to, decoration, widget: true });
  };
  const mark = (from: number, to: number, decoration: Decoration) => {
    if (from < to) marks.push(decoration.range(from, to));
  };
  const lineClass = (pos: number, name: string) => {
    const line = doc.lineAt(pos);
    const classes = lineClasses.get(line.from) ?? [];
    classes.push(name);
    lineClasses.set(line.from, classes);
  };
  const eachLine = (from: number, to: number, visit: (from: number, to: number) => void) => {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      visit(line.from, line.to);
      pos = line.to + 1;
    }
  };
  /** A syntax mark: shown dimmed while its element is selected, otherwise hidden. */
  const syntaxMark = (from: number, to: number, shown: boolean) => {
    if (shown) mark(from, to, syntax);
    else hide(from, to);
  };
  const spacesAfter = (pos: number): number => {
    const end = doc.lineAt(pos).to;
    let at = pos;
    while (at < end && isSpace(doc.sliceString(at, at + 1))) at += 1;
    return at;
  };

  const heading = (node: SyntaxNode, level: number) => {
    lineClass(node.from, `cm-md-h${level}`);
    const shown = touches(node.from, node.to);
    for (const headerMark of node.getChildren('HeaderMark')) {
      if (headerMark.from === node.from) {
        syntaxMark(headerMark.from, spacesAfter(headerMark.to), shown);
      } else {
        // A closing sequence: hide the spaces before it too.
        let from = headerMark.from;
        while (from > node.from && isSpace(doc.sliceString(from - 1, from))) from -= 1;
        syntaxMark(from, headerMark.to, shown);
      }
    }
  };

  const setextHeading = (node: SyntaxNode, level: number) => {
    const shown = touches(node.from, node.to);
    const underline = node.getChild('HeaderMark');
    eachLine(node.from, node.to, (from) => {
      if (underline && from === doc.lineAt(underline.from).from) {
        syntaxMark(underline.from, underline.to, shown);
      } else {
        lineClass(from, `cm-md-h${level}`);
      }
    });
  };

  const link = (node: SyntaxNode) => {
    const linkMarks = node.getChildren('LinkMark');
    const open = linkMarks[0];
    const close = linkMarks[1];
    if (!open || !close) return;
    const url = node.getChild('URL');
    const href = url ? doc.sliceString(url.from, url.to) : null;
    mark(
      open.to,
      close.from,
      Decoration.mark({
        class: 'cm-md-link',
        attributes: href === null ? {} : { 'data-href': href },
      }),
    );
    const shown = touches(node.from, node.to);
    syntaxMark(open.from, open.to, shown);
    syntaxMark(close.from, node.to, shown);
  };

  const listItem = (node: SyntaxNode) => {
    const listMark = node.getChild('ListMark');
    const list = node.parent;
    if (!listMark || !list) return;
    let depth = 0;
    for (let parent: SyntaxNode | null = list; parent; parent = parent.parent) {
      if (parent.name === 'BulletList' || parent.name === 'OrderedList') depth += 1;
    }
    const first = doc.lineAt(listMark.from);
    let from = listMark.from;
    while (from > first.from && isSpace(doc.sliceString(from - 1, from))) from -= 1;
    let to = spacesAfter(listMark.to);
    const taskMarker = node.getChild('Task')?.getChild('TaskMarker');
    let widget: MarkerWidget;
    if (taskMarker?.from === to) {
      to = Math.min(spacesAfter(taskMarker.to), taskMarker.to + 1);
      const checked = doc.sliceString(taskMarker.from + 1, taskMarker.from + 2) !== ' ';
      widget = new MarkerWidget('task', '', checked);
    } else if (list.name === 'OrderedList') {
      widget = new MarkerWidget('number', doc.sliceString(listMark.from, listMark.to), false);
    } else {
      widget = new MarkerWidget('bullet', depth === 1 ? '•' : '◦', false);
    }
    const indent = to - first.from;
    eachLine(first.from, node.to, (lineFrom) => {
      listLines.set(lineFrom, {
        depth,
        indent,
        marker: lineFrom === first.from ? { from, to, widget } : null,
      });
    });
  };

  const codeBlock = (node: SyntaxNode, fenced: boolean) => {
    const first = doc.lineAt(node.from);
    const last = doc.lineAt(node.to);
    const shown = touches(node.from, node.to);
    const codeMarks = node.getChildren('CodeMark');
    const closing = codeMarks.length > 1 && last.number > first.number;
    eachLine(first.from, last.to, (from, to) => {
      lineClass(from, 'cm-md-codeblock');
      if (from === first.from) lineClass(from, 'cm-md-codeblock-first');
      if (from === last.from) lineClass(from, 'cm-md-codeblock-last');
      const fence = fenced && (from === first.from || (closing && from === last.from));
      if (!fence) return;
      // A hidden fence leaves a short line: the block's padding.
      if (shown) {
        mark(from, to, syntax);
      } else {
        hide(from, to);
        lineClass(from, 'cm-md-fence');
      }
    });
  };

  tree.iterate({
    enter: (ref) => {
      const node = ref.node;
      const name = ref.name;
      switch (name) {
        case 'Table': {
          const from = doc.lineAt(node.from).from;
          const to = doc.lineAt(node.to).to;
          if (touches(from, to)) {
            eachLine(from, to, (lineFrom) => {
              lineClass(lineFrom, 'cm-md-table-source');
            });
            return true;
          }
          replacements.push({
            from,
            to,
            decoration: Decoration.replace({
              widget: new TableWidget(doc.sliceString(from, to)),
              block: true,
            }),
            widget: true,
          });
          return false;
        }
        case 'ATXHeading1':
        case 'ATXHeading2':
        case 'ATXHeading3':
        case 'ATXHeading4':
        case 'ATXHeading5':
        case 'ATXHeading6':
          heading(node, Number(name.slice(-1)));
          return true;
        case 'SetextHeading1':
        case 'SetextHeading2':
          setextHeading(node, Number(name.slice(-1)));
          return true;
        case 'Emphasis':
        case 'StrongEmphasis':
        case 'Strikethrough':
        case 'InlineCode': {
          mark(node.from, node.to, Decoration.mark({ class: MARK_CLASSES[name] ?? '' }));
          const shown = touches(node.from, node.to);
          for (let child = node.firstChild; child; child = child.nextSibling) {
            if (MARK_NODES.has(child.name)) syntaxMark(child.from, child.to, shown);
          }
          return true;
        }
        case 'Link':
          link(node);
          return true;
        case 'Image': {
          if (touches(node.from, node.to)) {
            mark(node.from, node.to, syntax);
          } else {
            const url = node.getChild('URL');
            const open = node.getChild('LinkMark');
            const close = node.getChildren('LinkMark')[1];
            const alt = open && close ? doc.sliceString(open.to, close.from) : '';
            if (url) {
              replace(
                node.from,
                node.to,
                Decoration.replace({
                  widget: new ImageWidget(doc.sliceString(url.from, url.to), alt),
                }),
              );
            }
          }
          return false;
        }
        case 'Autolink': {
          const shown = touches(node.from, node.to);
          for (const linkMark of node.getChildren('LinkMark')) {
            syntaxMark(linkMark.from, linkMark.to, shown);
          }
          return true;
        }
        case 'URL': {
          const parent = node.parent?.name;
          if (parent === 'Link' || parent === 'Image') {
            mark(node.from, node.to, syntax);
          } else {
            const href = doc.sliceString(node.from, node.to);
            mark(
              node.from,
              node.to,
              Decoration.mark({ class: 'cm-md-link', attributes: { 'data-href': href } }),
            );
          }
          return false;
        }
        case 'LinkTitle':
        case 'LinkLabel':
          mark(node.from, node.to, syntax);
          return false;
        case 'Blockquote':
          eachLine(node.from, node.to, (from) => {
            lineClass(from, 'cm-md-quote');
          });
          return true;
        case 'QuoteMark': {
          const line = doc.lineAt(node.from);
          const to = Math.min(node.to + 1, spacesAfter(node.to));
          syntaxMark(node.from, to, touches(line.from, line.to));
          return false;
        }
        case 'ListItem':
          listItem(node);
          return true;
        case 'FencedCode':
          codeBlock(node, true);
          return false;
        case 'CodeBlock':
          codeBlock(node, false);
          return false;
        case 'HorizontalRule': {
          const line = doc.lineAt(node.from);
          if (touches(line.from, line.to)) mark(node.from, node.to, syntax);
          else replace(node.from, node.to, rule);
          return false;
        }
        case 'Escape':
          if (!touches(node.from, node.to)) hide(node.from, node.from + 1);
          return false;
        default:
          return true;
      }
    },
  });

  const lineStyles = new Map<number, string>();
  for (const [lineFrom, list] of listLines) {
    lineClass(lineFrom, 'cm-md-li');
    lineStyles.set(lineFrom, `--md-list-depth: ${String(list.depth)}`);
    const { marker } = list;
    if (marker) {
      lineClass(lineFrom, 'cm-md-li-start');
      if (within(marker.from, marker.to)) {
        mark(marker.from, marker.to, syntax);
      } else {
        replace(marker.from, marker.to, Decoration.replace({ widget: marker.widget }));
      }
      continue;
    }
    // Continuation lines: the indent that lines them up with the text is the padding.
    const line = doc.lineAt(lineFrom);
    let to = line.from;
    while (to < line.to && to - line.from < list.indent && isSpace(doc.sliceString(to, to + 1))) {
      to += 1;
    }
    if (to > line.from && !within(line.from, to)) hide(line.from, to);
  }
  const lines: Range<Decoration>[] = [];
  for (const [lineFrom, classes] of lineClasses) {
    const style = lineStyles.get(lineFrom);
    lines.push(
      Decoration.line({
        class: [...new Set(classes)].join(' '),
        attributes: style === undefined ? {} : { style },
      }).range(lineFrom),
    );
  }

  return Decoration.set(
    [
      ...lines,
      ...marks,
      ...withoutOverlaps(replacements).map(({ from, to, decoration }) =>
        decoration.range(from, to),
      ),
    ],
    true,
  );
};

const livePreviewField = StateField.define<DecorationSet>({
  create: buildLivePreview,
  update(decorations, tr) {
    // Redrawing the text an input method is composing would end the composition: keep the
    // decorations in place until it is done.
    if (tr.isUserEvent('input.type.compose')) return decorations.map(tr.changes);
    if (
      tr.docChanged ||
      tr.selection ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.effects.some((effect) => effect.is(refreshLivePreview))
    ) {
      return buildLivePreview(tr.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Calls `run` once composing has ended, when the editor may redraw again; returns the cleanup. */
const afterComposition = (view: EditorView, run: () => void): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onEnd = () => {
    clearTimeout(timer);
    // Some keyboards end one composition and start the next straight away.
    timer = setTimeout(() => {
      if (!view.composing) run();
    }, 50);
  };
  view.contentDOM.addEventListener('compositionend', onEnd);
  return () => {
    clearTimeout(timer);
    view.contentDOM.removeEventListener('compositionend', onEnd);
  };
};

const compositionRefresh = ViewPlugin.define((view) => ({
  destroy: afterComposition(view, () => {
    view.dispatch({ effects: refreshLivePreview.of(null) });
  }),
}));

/** Live preview: Markdown formatted as it is typed, its syntax shown only where the selection is. */
const remeasureSlot = new Compartment();

/**
 * Whether the line heights CodeMirror has on record differ from the lines on screen, and the first
 * line on screen with its offset from the top, to keep it there.
 */
/** The line heights CodeMirror has on record differ from the lines on screen. */
const heightsStale = (view: EditorView): boolean => {
  const lines = view.contentDOM.children;
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (!first || !last) return false;
  const onScreen =
    (last.getBoundingClientRect().bottom - first.getBoundingClientRect().top) / view.scaleY;
  const { top, bottom } = view.documentPadding;
  return Math.abs(onScreen - (view.contentHeight - top - bottom)) > 1;
};

/** The first line on screen and how far below the top of the scroller it starts. */
const topLine = (view: EditorView): { pos: number; offset: number } | null => {
  const scrollerTop = view.scrollDOM.getBoundingClientRect().top;
  for (const line of view.contentDOM.children) {
    const rect = line.getBoundingClientRect();
    if (rect.bottom > scrollerTop && line.classList.contains('cm-line')) {
      return { pos: view.posAtDOM(line), offset: (rect.top - scrollerTop) / view.scaleY };
    }
  }
  return null;
};

/**
 * Measures the lines again when their recorded heights are off. When CodeMirror meets a line
 * height it hasn't seen (a heading's, say) it re-estimates every line that holds a widget or hidden
 * text instead of keeping the height it just measured, and nothing measures them again until the
 * text is redrawn; meanwhile clicks and Home/End land on the wrong lines. A change of theme makes
 * it measure; the text on screen stays where it is.
 */
const heightCheck = ViewPlugin.fromClass(
  class {
    #fixes = 0;
    #timer: ReturnType<typeof setTimeout> | undefined;

    constructor(readonly view: EditorView) {
      this.check();
    }

    update(update: ViewUpdate) {
      if (update.heightChanged || update.geometryChanged) this.check();
    }

    check() {
      this.view.requestMeasure({
        key: this,
        read: heightsStale,
        write: (stale) => {
          if (!stale) {
            this.#fixes = 0;
            return;
          }
          if (this.#fixes >= 3) return;
          this.#fixes += 1;
          clearTimeout(this.#timer);
          this.#timer = setTimeout(() => {
            const { view } = this;
            const top = topLine(view);
            view.dispatch({
              effects: [
                remeasureSlot.reconfigure(EditorView.theme({})),
                ...(top
                  ? [EditorView.scrollIntoView(top.pos, { y: 'start', yMargin: top.offset })]
                  : []),
              ],
            });
          });
        },
      });
    }

    destroy() {
      clearTimeout(this.#timer);
    }
  },
);

export const livePreview: Extension = [
  livePreviewField,
  compositionRefresh,
  heightCheck,
  remeasureSlot.of([]),
];
