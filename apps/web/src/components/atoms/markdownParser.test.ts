import { describe, expect, it } from 'vitest';
import { marked } from './markdownParser.ts';

describe('marked', () => {
  it('shows raw HTML from the source as text', () => {
    const source =
      '<script>alert(1)</script>\n\nhi <img src=x onerror=alert(1)> there\n\n<div>x</div>';
    const html = marked.parse(source, { async: false });
    expect(html).not.toMatch(/<(script|img|div)/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
