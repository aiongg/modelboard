import type { AgentEntry, AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { isTaskPacket, protocolMessageLine, protocolToolLine } from './protocolLines.ts';
import { groupTranscript } from './transcript.ts';

const ok = (value: unknown) => ({ text: JSON.stringify(value), isError: false });

describe('protocolToolLine', () => {
  it('reads report, ask, task_create and show calls, bare or as Claude Code names them', () => {
    expect(
      protocolToolLine(
        'mcp__modelboard__report',
        {
          state: 'Tests pass.',
          cards: [{ kind: 'test_result', data: { command: 'pnpm test', outcome: 'passed' } }],
        },
        ok({ reported: true, cards: [{ cardId: 'c1', kind: 'test_result', version: 1 }] }),
      ),
    ).toEqual({
      kind: 'report',
      state: 'Tests pass.',
      cards: [{ cardId: 'c1', kind: 'test_result', title: 'pnpm test' }],
    });
    expect(
      protocolToolLine(
        'ask',
        {
          kind: 'decision',
          text: 'Which?',
          options: [{ label: 'A' }, { id: 'x', label: 'B', consequence: 'Slower' }],
          default: 'x',
          blocking: false,
        },
        null,
      ),
    ).toMatchObject({
      kind: 'ask',
      askId: null,
      options: [
        { id: 'a', label: 'A', consequence: null },
        { id: 'x', label: 'B', consequence: 'Slower' },
      ],
      defaultOptionId: 'x',
      blocking: false,
    });
    expect(
      protocolToolLine(
        'mcp__modelboard__task_create',
        { tasks: [{ title: 'Sub' }] },
        ok({ created: [{ taskId: 't2', key: 'MB-162', title: 'Sub', session: null }] }),
      ),
    ).toEqual({ kind: 'created', tasks: [{ taskId: 't2', key: 'MB-162' }], adopted: false });
    expect(
      protocolToolLine('show', { path: 'src/a.ts', range: { from: 3, to: 9 }, note: 'Here' }, null),
    ).toEqual({ kind: 'show', cardId: null, path: 'src/a.ts', from: 3, to: 9, note: 'Here' });
  });

  it('leaves other tools and failed calls as tool rows', () => {
    expect(protocolToolLine('Bash', { command: 'ls' }, ok({}))).toBeNull();
    expect(protocolToolLine('mcp__modelboard__board_read', {}, ok({}))).toBeNull();
    expect(
      protocolToolLine('close', { outcome: 'done' }, { text: 'needs evidence', isError: true }),
    ).toBeNull();
  });
});

describe('protocolMessageLine', () => {
  it('shows the Stop hook feedback as a sent-back line, by its reason', () => {
    expect(
      protocolMessageLine('Stop hook feedback:\nEnd the turn with report(), ask()…', 'user'),
    ).toEqual({ kind: 'sentBack', reason: 'no_report' });
    expect(
      protocolMessageLine(
        'Stop hook feedback:\nQuestions to the owner go through ask(): call it…',
        'user',
      ),
    ).toEqual({ kind: 'sentBack', reason: 'prose_question' });
  });

  it('shortens the messages the task router composes, and leaves other messages alone', () => {
    const from = {
      agentId: '00000000-0000-4000-8000-000000000002' as AgentId,
      agentSend: true as const,
    };
    expect(
      protocolMessageLine(
        'Updates on sub-tasks of your task:\n- MB-162 "Fix": done: merged\n\nRead one with task_read; close what is finished, or continue.',
        from,
      ),
    ).toEqual({
      kind: 'routed',
      lines: ['Updates on sub-tasks of your task:', 'MB-162 "Fix": done: merged'],
    });
    expect(protocolMessageLine('Please look at the login', from)).toBeNull();
    expect(protocolMessageLine('Stop hook feedback: from an agent', from)).toBeNull();
  });

  it('knows a task packet by its first lines', () => {
    expect(isTaskPacket('# MB-12 Fix the login\nTask id: abc. Lifecycle: open.')).toBe(true);
    expect(isTaskPacket('# Notes\nSomething')).toBe(false);
  });
});

describe('groupTranscript with task protocol', () => {
  const agentId = '00000000-0000-4000-8000-000000000001' as AgentId;
  const createdAt = '2026-01-01T00:00:00.000Z' as Timestamp;
  let seq = 0;
  const base = (id: string) => ({ id: id as EntryId, agentId, seq: ++seq, createdAt });
  const message = (id: string, text: string): AgentEntry => ({
    ...base(id),
    kind: 'user_message',
    text,
    source: 'user',
    attachments: [],
    pickup: null,
    handoff: false,
    manualHandoff: false,
    midTurn: false,
  });
  const call = (id: string, name: string, input: unknown = {}): AgentEntry => ({
    ...base(id),
    kind: 'tool_call',
    toolUseId: `use-${id}`,
    name,
    input,
    parentToolUseId: null,
    subagent: null,
    result: ok({}),
  });

  it('takes protocol calls out of the steps and keeps the Stop hook feedback in its turn', () => {
    const groups = groupTranscript({
      entries: [
        message('p', '# MB-1 Task\nTask id: t1. Lifecycle: open.'),
        call('r1', 'Read'),
        message('s', 'Stop hook feedback:\nEnd the turn with report()'),
        call('b1', 'Bash'),
        call('rep', 'mcp__modelboard__report', { state: 'Done.' }),
        {
          ...base('end'),
          kind: 'turn_result',
          durationMs: 1,
          isError: false,
          stopReason: null,
          error: null,
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          costUsd: 0,
        },
      ],
    });
    expect(groups.map((g) => (g.kind === 'protocol' ? `protocol:${g.line.kind}` : g.kind))).toEqual(
      ['user', 'steps', 'protocol:sentBack', 'steps', 'protocol:report'],
    );
    expect(groups[0]).toMatchObject({ kind: 'user', packet: true, delivery: 'delivered' });
  });
});
