import { quotedAgentText } from '@modelboard/shared';
import type { AgentEntry, AgentId, EntryId, MessageSource, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { isTaskPacket, packetBrief } from './protocol.ts';
import { groupTranscript } from './transcript.ts';

const ok = (value: unknown) => ({ text: JSON.stringify(value), isError: false });

describe('the chat of a task session', () => {
  const agentId = '00000000-0000-4000-8000-000000000001' as AgentId;
  const createdAt = '2026-01-01T00:00:00.000Z' as Timestamp;
  let seq = 0;
  const base = (id: string) => ({ id: id as EntryId, agentId, seq: ++seq, createdAt });
  const message = (id: string, text: string, source: MessageSource = 'user'): AgentEntry => ({
    ...base(id),
    kind: 'user_message',
    text,
    source,
    attachments: [],
    pickup: null,
    handoff: false,
    manualHandoff: false,
    midTurn: false,
  });
  const call = (
    id: string,
    name: string,
    result: { text: string; isError: boolean } = ok({}),
  ): AgentEntry => ({
    ...base(id),
    kind: 'tool_call',
    toolUseId: `use-${id}`,
    name,
    input: {},
    parentToolUseId: null,
    subagent: null,
    workflow: null,
    result,
  });
  const end = (id: string): AgentEntry => ({
    ...base(id),
    kind: 'turn_result',
    durationMs: 1,
    isError: false,
    stopReason: null,
    error: null,
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    costUsd: 0,
  });
  const shape = (groups: ReturnType<typeof groupTranscript>) =>
    groups.map((g) =>
      g.kind === 'steps' ? `steps:${g.steps.map((s) => s.id).join(',')}` : `${g.kind}:${g.id}`,
    );

  it('shows no task tool calls or Stop hook feedback, and folds routed updates', () => {
    const routedFrom = {
      agentId: '00000000-0000-4000-8000-000000000002' as AgentId,
      agentSend: true as const,
    };
    const groups = groupTranscript({
      entries: [
        message('p', '# MB-1 Task\nTask id: t1. Lifecycle: open.'),
        call('r1', 'Read'),
        message('s', 'Stop hook feedback:\nEnd the turn with report()'),
        call('b1', 'Bash'),
        call('rep', 'mcp__modelboard__report'),
        call('ask', 'mcp__modelboard__ask'),
        call('sub', 'task_create'),
        call('shw', 'show'),
        call('cls', 'close'),
        call('hnd', 'handoff'),
        end('e1'),
        message(
          'u',
          'Updates on sub-tasks of your task:\n- MB-2 "Fix": done: merged\n\nRead one with task_read.',
          routedFrom,
        ),
        call('rep2', 'report'),
        end('e2'),
        {
          ...base('n'),
          kind: 'notice',
          text: 'Stop hook feedback:\nQuestions to the owner go through ask()',
        },
      ],
    });
    expect(shape(groups)).toEqual(['user:p', 'steps:r1,b1', 'received:u']);
    expect(groups[0]).toMatchObject({
      kind: 'user',
      packet: { text: '', from: null },
      delivery: 'delivered',
    });
  });

  it('keeps a failed task tool call as a tool row, and other messages as bubbles', () => {
    const groups = groupTranscript({
      entries: [
        message('m', 'Please look at the login'),
        call('cls', 'close', { text: 'needs evidence', isError: true }),
        call('br', 'mcp__modelboard__board_read'),
      ],
    });
    expect(shape(groups)).toEqual(['user:m', 'steps:cls,br']);
  });

  it('knows a task packet by its first lines', () => {
    expect(isTaskPacket('# MB-12 Fix the login\nTask id: abc. Lifecycle: open.')).toBe(true);
    expect(isTaskPacket('# Notes\nSomething')).toBe(false);
  });

  const reminder = 'You work on this task as one of its sessions. End every turn with report().';

  it("shows the owner's brief, Markdown headings and all, up to the packet's next section", () => {
    const packet = [
      '# MB-12 Fix the login',
      'Task id: t1. Lifecycle: open.',
      '',
      '## Brief',
      'The login fails.',
      '',
      '## Steps',
      '- try it',
      '',
      '## State',
      'Looking.',
      '',
      reminder,
    ].join('\n');
    expect(packetBrief(packet)).toEqual({
      text: 'The login fails.\n\n## Steps\n- try it',
      from: null,
    });
  });

  it("shows an agent's brief without its quote markers, from the task that asked", () => {
    const packet = [
      '# MB-12.3 Fix the login',
      'Task id: t1. Lifecycle: open.',
      'Parent: MB-12 Login',
      'Requested by: MB-12 Login',
      '',
      '## Brief',
      quotedAgentText('t1-brief', 'a1', 'Fix it.\n\n## State\nnot a section'),
      '',
      '## Cards',
      '- c1 note: Plan — steps',
      '',
      reminder,
    ].join('\n');
    expect(packetBrief(packet)).toEqual({
      text: 'Fix it.\n\n## State\nnot a section',
      from: 'MB-12',
    });
  });

  it('shows no brief for a task without one', () => {
    const packet = ['# MB-1 T', 'Task id: t1. Lifecycle: open.', '', '## Brief', '(no brief)'];
    expect(packetBrief([...packet, '', reminder].join('\n')).text).toBe('');
  });
});
