import { describe, expect, it } from 'vitest';
import {
  insertQuote,
  parseDraft,
  quoteLabel,
  quoteText,
  removeQuote,
  serializeDraft,
  type Quote,
  type QuotedDraft,
} from './quotes.ts';

const reply: Quote = {
  source: { kind: 'message', entryId: 'e-4182', who: 'DS-31', at: '16:55' },
  text: "The other author's style-groups PR:\n\nthe spec says to leave that part out.",
};
const mine: Quote = {
  source: { kind: 'message', entryId: 'e-90', who: null, at: '16:50' },
  text: 'What about tables?',
};

describe('quotes in a message', () => {
  it('builds the message from quotes and replies, and parses it back for the chat', () => {
    let draft: QuotedDraft = { texts: [''], quotes: [] };
    draft = insertQuote(draft, null, reply).draft;
    draft = { ...draft, texts: [draft.texts[0] ?? '', 'Fine, but ping them on the PR.'] };
    draft = insertQuote(draft, null, mine).draft;
    draft = { ...draft, texts: [...draft.texts.slice(0, 2), 'Tomorrow morning.\n'] };

    const sent = serializeDraft(draft).trim();
    expect(sent).toBe(
      [
        '> [DS-31 reply, 16:55, entry e-4182]',
        "> The other author's style-groups PR:",
        '>',
        '> the spec says to leave that part out.',
        '',
        'Fine, but ping them on the PR.',
        '',
        '> [my message, 16:50, entry e-90]',
        '> What about tables?',
        '',
        'Tomorrow morning.',
      ].join('\n'),
    );

    const shown = parseDraft(sent);
    expect(shown.quotes).toEqual([reply, mine]);
    expect(shown.texts).toEqual(['', 'Fine, but ping them on the PR.', 'Tomorrow morning.']);
    expect(shown.quotes.map((q) => quoteLabel(q.source))).toEqual([
      'DS-31 reply · 16:55',
      'You · 16:50',
    ]);
  });

  it('keeps a draft exactly as typed, blank lines and empty parts included', () => {
    const drafts: QuotedDraft[] = [
      { texts: ['\n', '', '\n\nend\n'], quotes: [reply, mine] },
      { texts: ['', ''], quotes: [mine] },
      { texts: ['> an ordinary quote\n\nplain'], quotes: [] },
    ];
    for (const draft of drafts) {
      const text = serializeDraft(draft);
      expect(parseDraft(text)).toEqual(draft);
      expect(serializeDraft(parseDraft(text))).toBe(text);
    }
  });

  it('leaves a quote without a header, or a header inside a paragraph, as text', () => {
    const text = '> just a quote\n> more\n\nwords\n> [my message, 1:00, entry x]\n> hi';
    expect(parseDraft(text)).toEqual({ texts: [text], quotes: [] });
  });

  it('splits at the caret, and Backspace after a quote joins its parts again', () => {
    const { draft, caret } = insertQuote(
      { texts: ['first line\nsecond'], quotes: [] },
      { part: 0, offset: 11 },
      mine,
    );
    expect(draft.texts).toEqual(['first line', 'second']);
    expect(caret).toEqual({ part: 1, offset: 0 });
    expect(removeQuote(draft, 0)).toEqual({
      draft: { texts: ['first line\nsecond'], quotes: [] },
      caret: { part: 0, offset: 10 },
    });
  });

  it('cleans selected text', () => {
    expect(quoteText('  one  \r\n\n\n\ntwo\n')).toBe('one\n\ntwo');
  });
});
