import { describe, expect, it } from 'vitest';
import { stateFromTranscript } from '../src/tasks/state-backfill.ts';

const line = (value: object): string => JSON.stringify(value);
const assistant = (text: string, extra: object = {}): string =>
  line({
    type: 'assistant',
    message: { role: 'assistant', model: 'claude', content: [{ type: 'text', text }] },
    ...extra,
  });
const toolUse = line({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'report' }] },
});
const user = line({ type: 'user', message: { role: 'user', content: 'go on' } });

describe('stateFromTranscript', () => {
  it('takes the first paragraph of the last main-thread assistant text, as plain text', () => {
    const jsonl = [
      assistant('An older answer.'),
      user,
      assistant(
        '## Summary\n\n**Done:** the [parser](src/p.ts) handles `---` rules.\n- Tests pass\n\nMore detail.',
      ),
      toolUse,
      assistant('From a sub-agent.', { isSidechain: true }),
      assistant('API Error: overloaded', { isApiErrorMessage: true }),
      'not json',
      '',
    ].join('\n');
    expect(stateFromTranscript(jsonl)).toBe('Done: the parser handles --- rules. Tests pass');
  });

  it('skips code blocks and caps the length at a word', () => {
    const long = Array.from({ length: 120 }, (_, i) => `word${String(i)}`).join(' ');
    const state = stateFromTranscript(assistant('```ts\nconst x = 1;\n```\n\n' + long));
    expect(state?.startsWith('word0 word1')).toBe(true);
    expect(state?.length).toBeLessThanOrEqual(400);
    expect(state).toMatch(/ word\d+…$/);
    expect(long.includes(state?.slice(0, -1) ?? '')).toBe(true);
  });

  it('is null without assistant text', () => {
    expect(stateFromTranscript([user, toolUse].join('\n'))).toBeNull();
    expect(stateFromTranscript('')).toBeNull();
  });
});
