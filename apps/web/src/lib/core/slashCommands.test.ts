import { describe, expect, it } from 'vitest';
import { completeCommand, isCommand, matchCommands, slashQuery } from './slashCommands.ts';

const command = (name: string, aliases: string[] = []) => ({
  name,
  aliases,
  description: '',
  argumentHint: '',
});
const commands = [command('code-review'), command('review-all'), command('review', ['rv'])];

describe('slash command completion', () => {
  it('triggers only with the caret in a first word that starts with a slash', () => {
    expect(slashQuery('/', 1)).toBe('');
    expect(slashQuery('/rev now', 3)).toBe('rev');
    expect(slashQuery('/rev now', 5)).toBeNull();
    expect(slashQuery('/rev\nnow', 6)).toBeNull();
    expect(slashQuery('/rev', 0)).toBeNull();
    expect(slashQuery(' /rev', 5)).toBeNull();
  });

  it('puts an exact name first, then prefix matches, then substring matches', () => {
    const names = (query: string) => matchCommands(commands, query).map((c) => c.name);
    expect(names('review')).toEqual(['review', 'review-all', 'code-review']);
    expect(names('REV')).toEqual(['review-all', 'review', 'code-review']);
    expect(names('rv')).toEqual(['review']);
    expect(names('home/x')).toEqual([]);
  });

  it('knows a whole command, and completes the first word keeping the rest', () => {
    expect(isCommand(commands, '/rv ')).toBe(true);
    expect(isCommand(commands, '/revi')).toBe(false);
    expect(completeCommand('/rev', 'review')).toEqual({ text: '/review ', caret: 8 });
    expect(completeCommand('/rev  the diff', 'review').text).toBe('/review the diff');
  });
});
