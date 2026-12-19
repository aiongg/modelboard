import type {
  AgentEntry,
  AgentId,
  EntryId,
  MessageId,
  MessageSource,
  PermissionRequestId,
  Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { formatCost, formatElapsed, formatTokens, isCacheExpired } from './usage.ts';
import { writtenTaskIds } from './boardWrites.ts';
import { PROVISIONAL_SEQ_MIN } from '@modelboard/shared';
import {
  groupTranscript,
  mergeEntries,
  messageSender,
  rekeyEntries,
  resyncCursor,
  type TranscriptGroup,
} from './transcript.ts';

const agentId = '00000000-0000-4000-8000-000000000001' as AgentId;
const createdAt = '2026-01-01T00:00:00.000Z' as Timestamp;
let seq = 0;
const base = (id: string) => ({ id: id as EntryId, agentId, seq: ++seq, createdAt });

const user = (id: string, text = id, midTurn = false): AgentEntry => ({
  ...base(id),
  kind: 'user_message',
  text,
  source: 'user',
  attachments: [],
  pickup: null,
  handoff: false,
  manualHandoff: false,
  midTurn,
});
const text = (id: string, body = id): AgentEntry => ({
  ...base(id),
  kind: 'assistant_text',
  text: body,
});
const thinking = (id: string, body: string): AgentEntry => ({
  ...base(id),
  kind: 'thinking',
  text: body,
});
const tool = (
  id: string,
  name: string,
  opts: { parent?: string; result?: { text: string; isError: boolean } | null } = {},
): AgentEntry => ({
  ...base(id),
  kind: 'tool_call',
  toolUseId: `use-${id}`,
  name,
  input: {},
  parentToolUseId: opts.parent ? `use-${opts.parent}` : null,
  subagent: null,
  workflow: null,
  result: opts.result === undefined ? { text: 'ok', isError: false } : opts.result,
});
const done = (id: string, error: string | null = null): AgentEntry => ({
  ...base(id),
  kind: 'turn_result',
  durationMs: 10,
  isError: error !== null,
  stopReason: null,
  error,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: 0,
});
const permission = (id: string): AgentEntry => ({
  ...base(id),
  kind: 'permission_request',
  requestId: id as PermissionRequestId,
  toolName: 'Bash',
  input: { command: 'rm -rf build' },
  title: null,
  reason: null,
  answers: null,
  decision: 'pending',
});

/** Compact view of groups: kind and id, plus the fold label. */
const shape = (groups: TranscriptGroup[]) =>
  groups.map((g) => {
    if (g.kind === 'steps') return `steps:${g.label}`;
    if (g.kind === 'user') return `user:${g.id}:${g.delivery}`;
    return `${g.kind}:${g.id}`;
  });

describe('groupTranscript', () => {
  it('folds the steps between two texts and summarises simple folds', () => {
    const groups = groupTranscript({
      entries: [
        user('u1'),
        thinking('t0', ''),
        tool('r1', 'Read'),
        tool('r2', 'Read'),
        tool('b1', 'Bash'),
        text('a1'),
        thinking('t1', 'hmm'),
        tool('x1', 'TodoWrite'),
        text('a2'),
        done('d1'),
      ],
    });
    expect(shape(groups)).toEqual([
      'user:u1:delivered',
      'steps:Read 2 files, ran 1 command',
      'text:a1',
      'steps:2 steps',
      'text:a2',
    ]);
  });

  it('nests subagent calls under their parent call, even across folds', () => {
    const groups = groupTranscript({
      entries: [
        user('u1'),
        tool('task', 'Task', { result: null }),
        tool('sub1', 'Read', { parent: 'task' }),
        text('a1'),
        tool('sub2', 'Bash', { parent: 'task', result: { text: 'boom', isError: true } }),
      ],
    });
    const fold = groups[1];
    expect(fold?.kind).toBe('steps');
    if (fold?.kind !== 'steps') return;
    expect(fold.label).toBe('Ran 1 subagent');
    expect(fold.pending).toBe(true);
    expect(fold.failed).toBe(true);
    const [task] = fold.steps;
    expect(task?.kind === 'tool' && task.children.map((c) => c.id)).toEqual(['sub1', 'sub2']);
    expect(shape(groups)).toEqual(['user:u1:delivered', 'steps:Ran 1 subagent', 'text:a1']);
  });

  it('never folds permission requests and shows only failed turn results', () => {
    const groups = groupTranscript({
      entries: [
        user('u1'),
        tool('r1', 'Read'),
        permission('p1'),
        tool('b1', 'Bash'),
        done('d1', 'Rate limited'),
      ],
    });
    expect(shape(groups)).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'permission:p1',
      'steps:Ran 1 command',
      'notice:d1',
    ]);
    expect(groups.at(-1)).toMatchObject({ tone: 'error', text: 'Rate limited' });
  });

  it('shows a workflow on its own where it ran, between the folds around it', () => {
    const entries = [
      user('u1'),
      tool('r1', 'Read'),
      tool('w1', 'Workflow'),
      tool('b1', 'Bash'),
      text('a1'),
      done('d1'),
      user('u2'),
      text('a2'),
    ];
    const groups = groupTranscript({ entries });
    expect(shape(groups)).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'workflow:w1',
      'steps:Ran 1 command',
      'text:a1',
      'user:u2:delivered',
      'text:a2',
    ]);
    // One a sub-agent started stays in its parent's steps.
    const nested = [user('u3'), tool('s1', 'Agent'), tool('w2', 'Workflow', { parent: 's1' })];
    expect(shape(groupTranscript({ entries: nested }))).toEqual([
      'user:u3:delivered',
      'steps:Ran 1 subagent',
    ]);
  });

  it('shows a message sent during a turn after that turn, queued until it ends', () => {
    const running = [user('u1'), tool('r1', 'Read'), user('u2'), text('a1')];
    expect(shape(groupTranscript({ entries: running }))).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'text:a1',
      'user:u2:queued',
    ]);
    const finished = [...running, done('d1'), text('a2')];
    expect(shape(groupTranscript({ entries: finished }))).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'text:a1',
      'user:u2:delivered',
      'text:a2',
    ]);
  });

  it('shows messages the session file holds in place, though no turn result ended their turn', () => {
    // A local command (a model change, a command typed in Claude Code) is a user line with no
    // turn of Modelboard's; the owner's next message and its reply follow it.
    const filed = (id: string) => ({ ...user(id), inFile: true }) as AgentEntry;
    const entries = [user('u1'), text('a1'), done('d1'), filed('cmd'), filed('u2'), text('a2')];
    expect(shape(groupTranscript({ entries: [...entries, done('d2')] }))).toEqual([
      'user:u1:delivered',
      'text:a1',
      'user:cmd:delivered',
      'user:u2:delivered',
      'text:a2',
    ]);
  });

  it('shows a message that joined the prompt opening the turn as delivered, in place', () => {
    // A task start: the packet and the owner's message go to the model as one prompt.
    const start = [user('packet'), { ...user('owner'), joinsPrompt: true }, text('a1')];
    expect(shape(groupTranscript({ entries: start }))).toEqual([
      'user:packet:delivered',
      'user:owner:delivered',
      'text:a1',
    ]);
    // The turn ends with nothing waiting: the next message opens a turn of its own.
    const next = [...start, done('d1'), user('u2')];
    expect(shape(groupTranscript({ entries: next }))).toEqual([
      'user:packet:delivered',
      'user:owner:delivered',
      'text:a1',
      'user:u2:delivered',
    ]);
  });

  it('shows a message sent into the running turn last until the turn takes it in', () => {
    const sent = (awaitingStep: boolean): AgentEntry => ({
      ...base('u2'),
      kind: 'user_message',
      text: 'u2',
      source: 'user',
      attachments: [],
      pickup: null,
      handoff: false,
      manualHandoff: false,
      midTurn: true,
      awaitingStep,
    });
    const waiting = [user('u1'), tool('r1', 'Read'), sent(true), text('a1'), tool('r2', 'Bash')];
    expect(shape(groupTranscript({ entries: waiting }))).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'text:a1',
      'steps:Ran 1 command',
      'user:u2:next_step',
    ]);
    // The host moves it to where the turn took it in.
    const taken = [user('u1'), tool('r1', 'Read'), text('a1'), tool('r2', 'Bash')];
    taken.push(sent(false), text('a2'));
    expect(shape(groupTranscript({ entries: taken }))).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'text:a1',
      'steps:Ran 1 command',
      'user:u2:delivered',
      'text:a2',
    ]);
    // A turn that ended before taking it in: it shows after the turn, and holds no later turn.
    const stopped = [...waiting, done('d1'), user('u3'), text('a3')];
    expect(shape(groupTranscript({ entries: stopped })).slice(-3)).toEqual([
      'user:u2:delivered',
      'user:u3:delivered',
      'text:a3',
    ]);
  });

  it('appends streaming text, then optimistic messages the server has not echoed', () => {
    const entries = [user('u1'), tool('r1', 'Read'), user('m1')];
    const groups = groupTranscript({
      entries,
      delta: { entryId: 'live' as EntryId, kind: 'text', text: 'Partial' },
      outbox: [
        { id: 'm1' as MessageId, text: 'm1', createdAt, attachments: [], state: 'sent' },
        { id: 'm2' as MessageId, text: 'm2', createdAt, attachments: [], state: 'failed' },
      ],
    });
    expect(shape(groups)).toEqual([
      'user:u1:delivered',
      'steps:Read 1 file',
      'text:live',
      'user:m1:queued',
      'user:m2:failed',
    ]);
    expect(groups[2]).toMatchObject({ streaming: true, text: 'Partial' });
  });

  it('marks handoff requests by who asked, sent or still on its way', () => {
    const automatic = { ...user('h1', 'write a handoff'), handoff: true };
    const asked = { ...user('h2', 'write a handoff'), handoff: true, manualHandoff: true };
    const groups = groupTranscript({
      entries: [automatic, text('t1'), asked, text('t2')],
      outbox: [
        {
          id: 'h3' as MessageId,
          text: '',
          createdAt,
          attachments: [],
          state: 'sending',
          handoff: true,
        },
      ],
    });
    const users = groups.flatMap((g) => (g.kind === 'user' ? [g] : []));
    expect(users.map((g) => g.handoff)).toEqual(['automatic', 'manual', 'manual']);
    expect(users.at(-1)?.delivery).toBe('sending');
  });
});

describe('the Stop hook notice', () => {
  it('stays out of sight and keeps the turn it held open', () => {
    const notice: AgentEntry = {
      ...base('n1'),
      kind: 'notice',
      text: 'Stop hook feedback:\nEnd the turn with report(), ask()…',
    };
    const groups = groupTranscript({ entries: [user('u1'), text('a1'), notice, user('u2')] });
    expect(shape(groups)).toEqual(['user:u1:delivered', 'text:a1', 'user:u2:queued']);
  });
});

describe('board items a turn wrote', () => {
  const itemId = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
  const board = (
    id: string,
    tool: 'create' | 'update' | 'delete',
    input: object,
    result: { kind?: string; itemId?: string; error?: boolean } = {},
  ): AgentEntry => ({
    ...base(id),
    kind: 'tool_call',
    toolUseId: `use-${id}`,
    name: `mcp__modelboard__board_${tool}`,
    input,
    parentToolUseId: null,
    subagent: null,
    workflow: null,
    result: result.error
      ? { text: 'Not written', isError: true }
      : { text: JSON.stringify({ itemId: result.itemId, kind: result.kind }), isError: false },
  });
  /** The same call with today's name and fields. */
  const resource = (...args: Parameters<typeof board>): AgentEntry => {
    const entry = board(...args) as Extract<AgentEntry, { kind: 'tool_call' }>;
    const rename = (o: unknown) =>
      JSON.parse(JSON.stringify(o).replace('"itemId"', '"resourceId"')) as object;
    return {
      ...entry,
      name: entry.name.replace('__board_', '__resource_'),
      input: rename(entry.input),
      result: entry.result && {
        ...entry.result,
        text: entry.result.text.replace('"itemId"', '"resourceId"'),
      },
    };
  };
  const written = (groups: TranscriptGroup[]) =>
    groups.flatMap((g) => (g.kind === 'written' ? [g.items] : []));

  it('lists each created or changed item once after the turn, named by its latest content', () => {
    const groups = groupTranscript({
      entries: [
        user('u1'),
        board(
          'c1',
          'create',
          { kind: 'note', data: { text: '# Plan\n- one' } },
          {
            itemId: itemId(1),
            kind: 'note',
          },
        ),
        board('m1', 'update', { itemId: itemId(1), rect: { x: 4 } }, { kind: 'note' }),
        board('e1', 'update', { itemId: itemId(1), edits: [] }, { kind: 'note' }),
        resource(
          'w2',
          'update',
          { itemId: itemId(2), data: { text: 'Shopping' } },
          { kind: 'note' },
        ),
        resource(
          'c3',
          'create',
          { kind: 'note', data: { text: 'Scratch' } },
          {
            itemId: itemId(3),
            kind: 'note',
          },
        ),
        resource('d3', 'delete', { itemId: itemId(3) }),
        board('c4', 'create', { kind: 'note', data: { text: 'Bad' } }, { error: true }),
        board('m5', 'update', { itemId: itemId(5), rect: { x: 1 } }, { kind: 'note' }),
        text('t1'),
        done('d1'),
        user('u3'),
        board('c1b', 'update', { itemId: itemId(1), data: { text: 'Plan v2' } }, { kind: 'note' }),
        text('t2'),
      ],
    });
    expect(shape(groups)).toEqual([
      'user:u1:delivered',
      'steps:8 steps',
      'text:t1',
      'written:c1:written',
      'user:u3:delivered',
      'steps:1 step',
      'text:t2',
      'written:c1b:written',
    ]);
    expect(written(groups)).toEqual([
      [
        { itemId: itemId(1), kind: 'note', title: 'Plan', taskId: null },
        { itemId: itemId(2), kind: 'note', title: 'Shopping', taskId: null },
      ],
      [{ itemId: itemId(1), kind: 'note', title: 'Plan v2', taskId: null }],
    ]);
  });

  it('keeps the task each resource went to, from the create through later updates', () => {
    const taskId = '00000000-0000-4000-8000-000000000201';
    const call = (id: string, name: string, input: object, answer: object): AgentEntry => ({
      ...base(id),
      kind: 'tool_call',
      toolUseId: `use-${id}`,
      name: `mcp__modelboard__${name}`,
      input,
      parentToolUseId: null,
      subagent: null,
      workflow: null,
      result: { text: JSON.stringify(answer), isError: false },
    });
    const image = { kind: 'image', data: { path: 'shots/a.png' } };
    const entries = [
      user('u1'),
      call('c1', 'resource_create', image, { resourceId: itemId(1), kind: 'image', taskId }),
      call('c2', 'card_create', image, { cardId: itemId(2), kind: 'image', taskId }),
      call('c3', 'resource_create', image, { resourceId: itemId(3), kind: 'image', taskId }),
      call('u3', 'resource_update', { resourceId: itemId(3), data: { caption: 'B' } }, {}),
      call('d2', 'resource_delete', { resourceId: itemId(2) }, { deleted: true }),
      call('u4', 'resource_update', { resourceId: itemId(4), data: { text: 'x' } }, {}),
      text('t1'),
    ];
    expect(written(groupTranscript({ entries }))).toEqual([
      [
        { itemId: itemId(1), kind: 'image', title: null, taskId },
        { itemId: itemId(3), kind: 'image', title: null, taskId },
        { itemId: itemId(4), kind: null, title: null, taskId: null },
      ],
    ]);
    expect(writtenTaskIds(entries)).toEqual([taskId]);
  });
});

describe('usage formatting', () => {
  it('formats tokens, elapsed time, cost and cache expiry', () => {
    expect(
      [950, 1234, 250_000, 999_999, 1_200_000, 999_999_999, 112_810_000_000].map(formatTokens),
    ).toEqual(['950', '1.2k', '250k', '1M', '1.2M', '1B', '113B']);
    expect([5_000, 10 * 60_000, 3 * 3_600_000].map((ms) => formatElapsed(ms))).toEqual([
      'just now',
      '10 min ago',
      '3 h ago',
    ]);
    expect([12.3456, 0.5, 0.01234].map(formatCost)).toEqual(['$12.35', '$0.50', '$0.0123']);
    const at = Date.parse(createdAt);
    expect(isCacheExpired(createdAt, at + 59 * 60_000)).toBe(false);
    expect(isCacheExpired(createdAt, at + 61 * 60_000)).toBe(true);
    expect(isCacheExpired(null, at)).toBe(false);
  });
});

const at = (e: AgentEntry, n: number): AgentEntry => ({ ...e, seq: n });

describe('resyncCursor', () => {
  it('is the last seq when nothing is open or provisional', () => {
    expect(resyncCursor([at(user('c1'), 4), at(text('c2'), 7)])).toBe(7);
    expect(resyncCursor([])).toBe(0);
  });

  it('is the last final seq before the first open entry', () => {
    const open = at(tool('c3', 'Bash', { result: null }), 5);
    expect(resyncCursor([at(user('c5'), 4), open, at(text('c6'), 6)])).toBe(4);
    expect(resyncCursor([open])).toBe(0);
  });

  it('never exceeds a final seq when the first stale entry is provisional', () => {
    const provisional = at(text('c4'), PROVISIONAL_SEQ_MIN + 1);
    expect(resyncCursor([at(user('c7'), 4), at(text('c8'), 6), provisional])).toBe(6);
    expect(resyncCursor([provisional])).toBe(0);
  });

  it('fetches entries confirmed while a rekey was missed and replaces the provisional copies', () => {
    const p1 = at(text('m1'), PROVISIONAL_SEQ_MIN);
    const p2 = at(text('m2'), PROVISIONAL_SEQ_MIN + 1);
    const local = [at(user('m0'), 4), p1, p2];
    const cursor = resyncCursor(local);
    const server = [at(user('m0'), 4), at(text('m1'), 5), at(text('m2'), 6), at(text('m3'), 7)];
    const page = server.filter((e) => e.seq > cursor);
    expect(page.map((e) => e.id)).toEqual(['m1', 'm2', 'm3']);
    expect(mergeEntries(local, page).map((e) => [e.id, e.seq])).toEqual([
      ['m0', 4],
      ['m1', 5],
      ['m2', 6],
      ['m3', 7],
    ]);
  });
});

describe('rekeyEntries', () => {
  it('moves entries to their final seq, re-sorts and ignores unknown ids', () => {
    const a = at(user('r1'), 3);
    const b = at(text('r2'), PROVISIONAL_SEQ_MIN);
    const c = at(text('r3'), PROVISIONAL_SEQ_MIN + 1);
    const result = rekeyEntries(
      [a, b, c],
      [
        { id: 'r3', seq: 2 },
        { id: 'r2', seq: 9 },
        { id: 'nope', seq: 1 },
      ],
    );
    expect(result.map((e) => [e.id, e.seq])).toEqual([
      ['r3', 2],
      ['r1', 3],
      ['r2', 9],
    ]);
  });
});

describe('messages from other agents', () => {
  it('fold as received messages with their sender and without quote markers', () => {
    const fromAgent = (id: string, body: string, source: MessageSource): AgentEntry => ({
      ...(user(id, body) as Extract<AgentEntry, { kind: 'user_message' }>),
      source,
    });
    const other = '00000000-0000-4000-8000-000000000002' as AgentId;
    const peer: MessageSource = {
      agentId: other,
      peer: { machineId: 'm2', machineName: 'Studio', title: 'Builder' },
    };
    const groups = groupTranscript({
      entries: [
        user('mine', 'Ship it'),
        done('d1'),
        fromAgent(
          'p',
          '[agent message x1 start: from the agent "Lead" on this computer.]\nBuilt on main.\n[agent message x1 end]',
          peer,
        ),
        done('d2'),
        fromAgent(
          'u',
          'Updates on sub-tasks of your task:\n- MB-40.53 "Fix the login": done: merged\n\nRead one with task_read.',
          { agentId: other, agentSend: true },
        ),
        done('d3'),
      ],
    });
    expect(groups.map((g) => g.kind)).toEqual(['user', 'received', 'received']);
    expect(groups[0]).toMatchObject({ kind: 'user', text: 'Ship it', source: 'user' });
    expect(groups[1]).toMatchObject({ text: 'Built on main.', from: null, source: peer });
    expect(groups[2]).toMatchObject({
      text: expect.stringContaining('- MB-40.53 "Fix the login": done: merged') as unknown,
      from: 'MB-40.53 Fix the login',
      at: createdAt,
      delivery: 'delivered',
    });
  });
});

describe('messageSender', () => {
  it('names an agent here by title and one on another machine with its machine', () => {
    const title = (id: AgentId) => (id === agentId ? 'Planner' : null);
    expect(messageSender('user', title)).toBeNull();
    expect(messageSender({ agentId }, title)).toBe('Planner');
    const remote = {
      agentId,
      peer: { machineId: 'hub', machineName: 'Studio', title: 'Builder' },
    };
    expect(messageSender(remote, title)).toBe('Builder on Studio');
  });
});
