export interface NoteParts {
  /** Text of the leading heading; null when the note doesn't start with one. */
  readonly title: string | null;
  /** The Markdown below the title. */
  readonly body: string;
}

/** Splits a leading heading off a note, to show it in the title bar. */
export const splitNoteTitle = (text: string): NoteParts => {
  const match = /^\s*#{1,6}[ \t]+([^\n]+)(?:\n|$)/.exec(text);
  if (!match?.[1]) return { title: null, body: text };
  const title = match[1]
    .replace(/[ \t]+#+[ \t]*$/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`~]/g, '')
    .trim();
  return { title, body: text.slice(match[0].length).replace(/^\s*\n/, '') };
};
