import type { AgentId, SubagentStep, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../src/runtime/session-file.ts';
import { parseSubagentMeta, runEntries, stepFromRun } from '../src/sessions/subagent-steps.ts';

const at = (s: number) => `2026-01-01T00:00:${String(s).padStart(2, '0')}.000Z` as Timestamp;

const fileEntry = (id: string, kind: 'tool_call' | 'assistant_text', s: number): FileEntry =>
  ({
    entry:
      kind === 'tool_call'
        ? {
            id,
            kind,
            toolUseId: id,
            name: 'Read',
            input: {},
            parentToolUseId: null,
            result: null,
            subagent: null,
          }
        : { id, kind, text: 'report' },
    lineOffset: s,
    block: 0,
    createdAt: at(s),
  }) as FileEntry;

const base: SubagentStep = {
  agentType: 'Explore',
  description: 'call description',
  model: null,
  status: 'running',
  startedAt: null,
  endedAt: null,
  toolCount: 0,
  tokens: null,
};

const meta = (over: object = {}) => {
  const parsed = parseSubagentMeta(
    JSON.stringify({
      agentType: 'reviewer',
      description: 'Review it',
      toolUseId: 'toolu_1',
      pickedEffortModel: 'claude-opus-5-5',
      finished: true,
      ...over,
    }),
  );
  if (parsed === null) throw new Error('meta fixture is invalid');
  return parsed;
};

describe('subagent step metadata', () => {
  it('reads Claude Code meta files and rejects others', () => {
    expect(meta()).toEqual({
      toolUseId: 'toolu_1',
      agentType: 'reviewer',
      description: 'Review it',
      model: 'claude-opus-5-5',
      finished: true,
    });
    expect(parseSubagentMeta('{"agentType":"x"}')).toBeNull();
    expect(parseSubagentMeta('not json')).toBeNull();
  });

  it('derives a finished run from its file: times, tool count, meta overrides', () => {
    const entries = [
      fileEntry('t1', 'tool_call', 2),
      fileEntry('t2', 'tool_call', 5),
      fileEntry('m1', 'assistant_text', 9),
    ];
    expect(stepFromRun(base, meta(), entries)).toEqual({
      agentType: 'reviewer',
      description: 'Review it',
      model: 'claude-opus-5-5',
      status: 'done',
      startedAt: at(2),
      endedAt: at(9),
      toolCount: 2,
      tokens: null,
    });
  });

  it('keeps the call status for an unfinished run, and a failure for a finished one', () => {
    const entries = [fileEntry('t1', 'tool_call', 2)];
    const running = stepFromRun(base, meta({ finished: false }), entries);
    expect(running).toMatchObject({ status: 'running', endedAt: null, toolCount: 1 });
    const failed = stepFromRun({ ...base, status: 'failed' }, meta(), entries);
    expect(failed.status).toBe('failed');
  });

  it('numbers a run entries from 1 under the agent', () => {
    const list = runEntries('a1' as AgentId, [
      fileEntry('t1', 'tool_call', 2),
      fileEntry('m1', 'assistant_text', 3),
    ]);
    expect(list.map((e) => [e.seq, e.agentId, e.createdAt])).toEqual([
      [1, 'a1', at(2)],
      [2, 'a1', at(3)],
    ]);
  });
});
