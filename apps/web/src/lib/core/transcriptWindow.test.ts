import { describe, expect, it } from 'vitest';
import type { ToolStep, TranscriptGroup } from './transcript.ts';
import { groupWithStep, limitAfterGrowth, limitShowing, windowStart } from './transcriptWindow.ts';

const tool = (toolUseId: string, children: ToolStep[] = []): ToolStep => ({
  kind: 'tool',
  id: toolUseId,
  name: 'Agent',
  input: {},
  result: null,
  toolUseId,
  subagent: null,
  workflow: null,
  children,
});

describe('transcript window', () => {
  it('starts at the first group when the transcript is shorter than the limit', () => {
    expect(windowStart(30, 50)).toBe(0);
    expect(windowStart(470, 50)).toBe(420);
  });

  it('widens to show a group above the window with a few above it, never narrows', () => {
    expect(windowStart(470, limitShowing(470, 50, 100))).toBe(95);
    expect(windowStart(470, limitShowing(470, 50, 2))).toBe(0);
    expect(limitShowing(470, 50, 460)).toBe(50);
  });

  it('keeps its first group as the transcript grows while scrolled up, slides when pinned', () => {
    expect(windowStart(475, limitAfterGrowth(50, 5, false))).toBe(windowStart(470, 50));
    expect(limitAfterGrowth(50, 5, true)).toBe(50);
  });

  it('finds the group holding a tool call, also one a sub-agent made', () => {
    const groups: TranscriptGroup[] = [
      { kind: 'notice', id: 'n', text: '', tone: 'info' },
      {
        kind: 'steps',
        id: 's',
        steps: [tool('a', [tool('b')])],
        label: '',
        pending: false,
        failed: false,
      },
      { kind: 'workflow', id: 'w', step: tool('c') },
    ];
    expect(groupWithStep(groups, 'b')).toBe(1);
    expect(groupWithStep(groups, 'c')).toBe(2);
    expect(groupWithStep(groups, 'x')).toBe(-1);
  });
});
