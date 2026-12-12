import { Marked, Renderer, type Tokens } from 'marked';

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const plain = new Renderer();

/** A code block with its copy button. */
export const codeBlock = (token: Tokens.Code): string =>
  `<div class="code-block">${plain.code(token)}<button type="button" data-copy-code aria-label="Copy code" title="Copy code"></button></div>`;

/** Raw HTML in the source is shown as text, never rendered. */
export const marked = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    code: codeBlock,
  },
});
