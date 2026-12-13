import { Marked, Renderer, type Tokens } from 'marked';

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const plain = new Renderer();

/** A code block with its copy button. */
export const codeBlock = (token: Tokens.Code): string =>
  `<div class="code-block">${plain.code(token)}<button type="button" data-copy-code aria-label="Copy code" title="Copy code"></button></div>`;

const cellHtml = (
  parser: { parseInline: (tokens: Tokens.Generic[]) => string },
  cell: Tokens.TableCell,
  tag: 'th' | 'td',
  label: string | null,
): string => {
  const align = cell.align ? ` align="${cell.align}"` : '';
  const data = label === null ? '' : ` data-label="${escapeHtml(label).replace(/"/g, '&quot;')}"`;
  return `<${tag}${align}${data}>${parser.parseInline(cell.tokens)}</${tag}>`;
};

/**
 * A table whose body cells carry their column's header as `data-label`, so narrow screens can
 * stack each row as "Header: value" lines in CSS.
 */
export const labelledTable = (
  parser: { parseInline: (tokens: Tokens.Generic[]) => string },
  token: Tokens.Table,
): string => {
  const head = token.header.map((cell) => cellHtml(parser, cell, 'th', null)).join('');
  const rows = token.rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, i) => cellHtml(parser, cell, 'td', token.header[i]?.text ?? ''))
          .join('')}</tr>`,
    )
    .join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>\n`;
};

/** Raw HTML in the source is shown as text, never rendered. */
export const marked = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    code: codeBlock,
    table(token) {
      return labelledTable(this.parser, token);
    },
  },
});
