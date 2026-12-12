import type { SlashCommand } from '@modelboard/shared';

const firstWordEnd = (text: string): number => {
  const space = text.search(/\s/);
  return space < 0 ? text.length : space;
};

/**
 * What to complete: the first word without its slash, while the text starts with "/" and the
 * caret is in that word. Null otherwise.
 */
export const slashQuery = (text: string, caret: number): string | null => {
  if (!text.startsWith('/')) return null;
  const end = firstWordEnd(text);
  return caret >= 1 && caret <= end ? text.slice(1, end) : null;
};

const rank = (command: SlashCommand, query: string): number => {
  const names = [command.name, ...command.aliases].map((n) => n.toLowerCase());
  if (names.includes(query)) return 0;
  if (names.some((n) => n.startsWith(query))) return 1;
  return names.some((n) => n.includes(query)) ? 2 : 3;
};

/** An exact name first, then prefix matches, then substring matches, each in the given order. */
export const matchCommands = (commands: readonly SlashCommand[], query: string): SlashCommand[] => {
  const needle = query.toLowerCase();
  return commands
    .map((command) => ({ command, rank: rank(command, needle) }))
    .filter((m) => m.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((m) => m.command);
};

/** The text is a whole command, so Enter has nothing to complete. */
export const isCommand = (commands: readonly SlashCommand[], text: string): boolean => {
  const word = text.trim();
  return commands.some((c) => [c.name, ...c.aliases].some((name) => word === `/${name}`));
};

/** The text with its first word replaced by the command, and where the caret goes. */
export const completeCommand = (text: string, name: string): { text: string; caret: number } => {
  const head = `/${name} `;
  return { text: head + text.slice(firstWordEnd(text)).replace(/^[ \t]+/, ''), caret: head.length };
};
