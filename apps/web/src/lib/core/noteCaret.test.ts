import { describe, expect, it } from 'vitest';
import { sourceOffset } from './noteCaret.ts';

describe('sourceOffset', () => {
  it('finds a caret in rendered text in the Markdown source', () => {
    const source = '# Title\n\nSome **bold** text and a [link](http://x) here';
    // The read view renders the body after the title.
    const texts = ['Some ', 'bold', ' text and a ', 'link', ' here'];
    expect(sourceOffset(source, 9, texts, 1, 2)).toBe(source.indexOf('bold') + 2);
    expect(sourceOffset(source, 9, texts, 4, 1)).toBe(source.indexOf(' here') + 1);
  });

  it('tells repeated words apart by their order', () => {
    const source = 'a *b* a b';
    expect(sourceOffset(source, 0, ['a ', 'b', ' a b'], 2, 3)).toBe(8);
  });

  it('falls back to the text before the caret when the node is not verbatim', () => {
    const source = 'x\n\nTom &amp; Jerry';
    expect(sourceOffset(source, 0, ['x', '\n', 'Tom & Jerry'], 2, 3)).toBe(6);
  });
});
