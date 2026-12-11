import { describe, expect, it } from 'vitest';
import { toolInputSummary } from './toolSummary.ts';

describe('toolInputSummary', () => {
  it('names a question for the user by its first question', () => {
    const input = { questions: [{ question: 'Which branch?', options: [] }, { question: 'No' }] };
    expect(toolInputSummary('AskUserQuestion', input)).toBe('Which branch?');
    expect(toolInputSummary('Bash', { command: 'pnpm test\nmore' })).toBe('pnpm test');
  });
});
