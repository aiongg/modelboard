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

  it('labels table cells with their column header', () => {
    const html = marked.parse('| Name | Size |\n| --- | --- |\n| a | **1** |', { async: false });
    expect(html).toContain('<td data-label="Name">a</td>');
    expect(html).toContain('<td data-label="Size"><strong>1</strong></td>');
    expect(html).toContain('<th>Name</th>');
  });
});
