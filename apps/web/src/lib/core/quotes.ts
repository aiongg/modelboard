/**
 * Quotes in the owner's messages. A quote is a Markdown block whose first line names its
 * source:
 *
 * ```
 * > [DS-31 reply, 16:55, entry <entryId>]
 * > The quoted text.
 * ```
 *
 * The composer's draft is the message text itself, so a draft with quotes survives a reload
 * like any unsent text. In the draft, a quote block sits between two text parts with a blank
 * line on each side (`serializeDraft`); `parseDraft` splits it back.
 */

/** A chat entry: the agent's reply or the owner's message. */
export interface MessageQuoteSource {
  readonly kind: 'message';
  readonly entryId: string;
  /** The agent's name (a task key or title) for its reply; null for the owner's own message. */
  readonly who: string | null;
  /** The entry's time as shown in the chat. */
  readonly at: string;
}

/** Lines of a project file. `to` equals `from` for one line. */
export interface FileQuoteSource {
  readonly kind: 'file';
  readonly path: string;
  readonly from: number;
  readonly to: number;
}

/** Lines of one side of a diff: the old file or the new one. */
export interface DiffQuoteSource {
  readonly kind: 'diff';
  readonly path: string;
  readonly side: 'old' | 'new';
  readonly from: number;
  readonly to: number;
}

/** A resource of the task's panel: selected text of it, or the whole (an empty quote text). */
export interface ResourceQuoteSource {
  readonly kind: 'resource';
  readonly id: string;
  readonly title: string;
}

/** Where a quote comes from. Each kind has one header form (`quoteHeader`). */
export type QuoteSource =
  MessageQuoteSource | FileQuoteSource | DiffQuoteSource | ResourceQuoteSource;

export interface Quote {
  readonly source: QuoteSource;
  readonly text: string;
}

/** The composer a task's panel quotes into. */
export interface QuoteSink {
  /** Adds the quote to the draft without moving the focus; false: the message has no room. */
  add: (quote: Quote) => boolean;
  /** How many quotes the draft holds now. */
  count: () => number;
  /** Puts the caret in the composer. */
  focus: () => void;
}

/** A draft split at its quotes: `texts` has one more part than `quotes`, around each quote. */
export interface QuotedDraft {
  readonly texts: readonly string[];
  readonly quotes: readonly Quote[];
}

/** A caret position in a `QuotedDraft`: the text part and the offset in it. */
export interface DraftCaret {
  readonly part: number;
  readonly offset: number;
}

const OWNER = 'my message';
const REPLY = ' reply';

/** Header fields lose what would end them early. */
const field = (text: string): string => text.replace(/[,\]\n]/g, ' ').trim();

const lineSpan = (from: number, to: number): string => (to > from ? `${from}-${to}` : `${from}`);

/** The quote's first line, without the `> ` prefix. */
export const quoteHeader = (source: QuoteSource): string => {
  if (source.kind === 'file') {
    return `[file ${source.path.replace(/[\n\]]/g, ' ')}:${lineSpan(source.from, source.to)}]`;
  }
  if (source.kind === 'diff') {
    const path = source.path.replace(/[\n\]]/g, ' ');
    return `[diff ${path} ${source.side}:${lineSpan(source.from, source.to)}]`;
  }
  if (source.kind === 'resource') {
    return `[resource ${source.id} "${source.title.replace(/["\]\n]/g, ' ').trim()}"]`;
  }
  const who = source.who === null ? OWNER : `${field(source.who)}${REPLY}`;
  return `[${who}, ${field(source.at) || '?'}, entry ${source.entryId}]`;
};

const FILE_HEADER = /^> \[file (.+):(\d+)(?:-(\d+))?\]$/;
const DIFF_HEADER = /^> \[diff (.+) (old|new):(\d+)(?:-(\d+))?\]$/;
const RESOURCE_HEADER = /^> \[resource ([\w:-]+) "([^"\]\n]*)"\]$/;
const MESSAGE_HEADER = /^> \[([^,\]\n]+), ([^\]\n]+), entry ([\w:-]+)\]$/;

/** The source a header line names; null for any other line, an ordinary quote's included. */
export const parseQuoteHeader = (line: string): QuoteSource | null => {
  const file = FILE_HEADER.exec(line);
  if (file) {
    const from = Number(file[2]);
    return { kind: 'file', path: file[1] ?? '', from, to: Number(file[3] ?? from) };
  }
  const diff = DIFF_HEADER.exec(line);
  if (diff) {
    const from = Number(diff[3]);
    const side = diff[2] === 'old' ? 'old' : 'new';
    return { kind: 'diff', path: diff[1] ?? '', side, from, to: Number(diff[4] ?? from) };
  }
  const resource = RESOURCE_HEADER.exec(line);
  if (resource) return { kind: 'resource', id: resource[1] ?? '', title: resource[2] ?? '' };
  const message = MESSAGE_HEADER.exec(line);
  if (message) {
    const [, label = '', at = '', entryId = ''] = message;
    if (label === OWNER) return { kind: 'message', entryId, who: null, at };
    if (label.endsWith(REPLY)) {
      return { kind: 'message', entryId, who: label.slice(0, -REPLY.length), at };
    }
  }
  return null;
};

/** How the composer and the chat name a source: "DS-31 reply · 16:55", "You · 16:50". */
export const quoteLabel = (source: QuoteSource): string => {
  if (source.kind === 'file') return `${source.path}:${lineSpan(source.from, source.to)}`;
  if (source.kind === 'diff') {
    return `${source.path} (${source.side}) ${lineSpan(source.from, source.to)}`;
  }
  if (source.kind === 'resource') return source.title || 'Resource';
  return `${source.who === null ? 'You' : `${source.who}${REPLY}`} · ${source.at}`;
};

/** Selected text as a quote holds it: trimmed, no run of blank lines. */
export const quoteText = (selected: string): string =>
  selected
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const quoteBlock = (quote: Quote): string =>
  [
    `> ${quoteHeader(quote.source)}`,
    ...(quote.text === '' ? [] : quote.text.split('\n')).map((line) =>
      line === '' ? '>' : `> ${line}`,
    ),
  ].join('\n');

/** The draft as the message text the agent receives (before trimming). */
export const serializeDraft = (draft: QuotedDraft): string => {
  let text = draft.texts[0] ?? '';
  draft.quotes.forEach((quote, index) => {
    text += `\n\n${quoteBlock(quote)}\n\n${draft.texts[index + 1] ?? ''}`;
  });
  return text;
};

/**
 * Splits text at its quote blocks: a header line at the start or after a blank line, the `>`
 * lines under it, then a blank line or the end. A quote without a header stays text.
 * `serializeDraft(parseDraft(s))` is `s` for every `s` `serializeDraft` made.
 */
export const parseDraft = (text: string): QuotedDraft => {
  const lines = text.split('\n');
  const texts: string[] = [];
  const quotes: Quote[] = [];
  let current: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const source = index === 0 || lines[index - 1] === '' ? parseQuoteHeader(line) : null;
    let end = index + 1;
    while (source && end < lines.length && (lines[end] ?? '').startsWith('>')) end += 1;
    if (!source || (end < lines.length && lines[end] !== '')) {
      current.push(line);
      index += 1;
      continue;
    }
    // The blank line before the header separates it from the text before.
    texts.push((index === 0 ? current : current.slice(0, -1)).join('\n'));
    quotes.push({
      source,
      text: lines
        .slice(index + 1, end)
        .map((l) => (l.startsWith('> ') ? l.slice(2) : l.slice(1)))
        .join('\n'),
    });
    current = [];
    // So does the blank line after the quote.
    index = end + 1;
  }
  texts.push(current.join('\n'));
  return { texts, quotes };
};

/**
 * Puts a quote at the caret, splitting its text part, or after the last part when `at` is null.
 * The caret goes to the start of the part under the quote.
 */
export const insertQuote = (
  draft: QuotedDraft,
  at: DraftCaret | null,
  quote: Quote,
): { draft: QuotedDraft; caret: DraftCaret } => {
  const part = at?.part ?? draft.texts.length - 1;
  const text = draft.texts[part] ?? '';
  const offset = at === null ? text.length : Math.min(at.offset, text.length);
  const before = text.slice(0, offset).replace(/\n+$/, '');
  const after = text.slice(offset).replace(/^\n+/, '');
  return {
    draft: {
      texts: [...draft.texts.slice(0, part), before, after, ...draft.texts.slice(part + 1)],
      quotes: [...draft.quotes.slice(0, part), quote, ...draft.quotes.slice(part)],
    },
    caret: { part: part + 1, offset: 0 },
  };
};

/**
 * Takes out a quote and joins the text parts around it, on separate lines. The caret goes where
 * they meet.
 */
export const removeQuote = (
  draft: QuotedDraft,
  index: number,
): { draft: QuotedDraft; caret: DraftCaret } => {
  const before = draft.texts[index] ?? '';
  const after = draft.texts[index + 1] ?? '';
  const joined = before !== '' && after !== '' ? `${before}\n${after}` : before + after;
  return {
    draft: {
      texts: [...draft.texts.slice(0, index), joined, ...draft.texts.slice(index + 2)],
      quotes: [...draft.quotes.slice(0, index), ...draft.quotes.slice(index + 1)],
    },
    caret: { part: index, offset: before.length },
  };
};
