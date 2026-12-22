import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Timestamp } from '@modelboard/shared';
import type { RuntimeOutput } from '../src/runtime/agent-runtime.ts';
import { SdkNormalizer } from '../src/runtime/normalize.ts';

// Recorded-shape fixtures, trimmed to the fields the mapping reads.
const sdk = (m: Record<string, unknown>): SDKMessage =>
  ({ uuid: 'u', session_id: 's1', parent_tool_use_id: null, ...m }) as unknown as SDKMessage;

const stream = (event: Record<string, unknown>, parent: string | null = null) =>
  sdk({ type: 'stream_event', event, parent_tool_use_id: parent });

const assistant = (id: string, content: unknown[], parent: string | null = null) =>
  sdk({
    type: 'assistant',
    message: { id, role: 'assistant', content },
    parent_tool_use_id: parent,
  });

const toolResult = (toolUseId: string, content: unknown, isError = false) =>
  sdk({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }],
    },
  });

const result = (cumulative: { input: number; output: number; cost: number }, extra = {}) =>
  sdk({
    type: 'result',
    subtype: 'success',
    duration_ms: 1200,
    is_error: false,
    stop_reason: 'end_turn',
    result: 'done',
    total_cost_usd: cumulative.cost,
    usage: {
      input_tokens: 1,
      output_tokens: 1,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
    modelUsage: {
      'claude-sonnet': {
        inputTokens: cumulative.input,
        outputTokens: cumulative.output,
        cacheReadInputTokens: 100,
        cacheCreationInputTokens: 10,
        costUSD: cumulative.cost,
        webSearchRequests: 0,
        contextWindow: 200_000,
        maxOutputTokens: 32_000,
      },
    },
    ...extra,
  });

const run = (normalizer: SdkNormalizer, messages: SDKMessage[]): RuntimeOutput[] =>
  messages.flatMap((m) => normalizer.push(m));

let ids = 0;
const newId = () => `id-${String(++ids)}`;

describe('SdkNormalizer', () => {
  it('reports the main conversation’s context from its requests, not a subagent’s', () => {
    const request = (cacheRead: number, parent: string | null) =>
      sdk({
        type: 'assistant',
        message: {
          id: 'msg_1',
          role: 'assistant',
          content: [],
          usage: {
            input_tokens: 5,
            output_tokens: 20,
            cache_read_input_tokens: cacheRead,
            cache_creation_input_tokens: 300,
          },
        },
        parent_tool_use_id: parent,
      });
    const out = run(new SdkNormalizer(newId), [request(250_000, null), request(9_000, 'toolu_1')]);
    expect(out.filter((o) => o.type === 'context')).toEqual([
      { type: 'context', usedTokens: 250_325 },
    ]);
  });

  it('maps a turn with streamed text, thinking, a tool call and its result', () => {
    const out = run(new SdkNormalizer(newId), [
      sdk({ type: 'system', subtype: 'init' }),
      stream({ type: 'message_start', message: { id: 'msg_1' } }),
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }),
      stream({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'Hm' },
      }),
      assistant('msg_1', [{ type: 'thinking', thinking: 'Hm', signature: 'x' }]),
      stream({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'text_delta', text: 'Look' },
      }),
      stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'ing' } }),
      assistant('msg_1', [{ type: 'text', text: 'Looking' }]),
      assistant('msg_1', [
        { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
      ]),
      toolResult('toolu_1', [{ type: 'text', text: 'a.txt' }]),
      result({ input: 50, output: 20, cost: 0.01 }),
    ]);

    expect(out).toEqual([
      { type: 'session', sessionId: 's1' },
      { type: 'step' },
      { type: 'delta', entryId: 'msg_1:0', kind: 'thinking', text: 'Hm' },
      { type: 'entry', entry: { id: 'msg_1:0', kind: 'thinking', text: 'Hm' } },
      { type: 'delta', entryId: 'msg_1:1', kind: 'text', text: 'Look' },
      { type: 'delta', entryId: 'msg_1:1', kind: 'text', text: 'ing' },
      { type: 'entry', entry: { id: 'msg_1:1', kind: 'assistant_text', text: 'Looking' } },
      {
        type: 'entry',
        entry: {
          id: 'toolu_1',
          kind: 'tool_call',
          toolUseId: 'toolu_1',
          name: 'Bash',
          input: { command: 'ls' },
          parentToolUseId: null,
          subagent: null,
          workflow: null,
          result: null,
        },
      },
      {
        type: 'entry',
        entry: expect.objectContaining({
          id: 'toolu_1',
          result: { text: 'a.txt', isError: false },
        }) as unknown,
      },
      {
        type: 'turn_end',
        entry: {
          id: expect.any(String) as unknown,
          kind: 'turn_result',
          durationMs: 1200,
          isError: false,
          stopReason: 'end_turn',
          error: null,
          usage: { inputTokens: 50, outputTokens: 20, cacheReadTokens: 100, cacheWriteTokens: 10 },
          costUsd: 0.01,
        },
      },
    ]);
  });

  it('keeps subagent output out of the transcript and counts it on the Agent call', () => {
    const normalizer = new SdkNormalizer(
      newId,
      null,
      () => '2026-01-01T00:00:10.000Z' as Timestamp,
    );
    const out = run(normalizer, [
      assistant('msg_1', [
        {
          type: 'tool_use',
          id: 'toolu_task',
          name: 'Agent',
          input: { subagent_type: 'Explore', description: 'Find routes', model: 'haiku' },
        },
      ]),
      stream(
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } },
        'toolu_task',
      ),
      assistant('msg_sub', [{ type: 'text', text: 'sub thinking aloud' }], 'toolu_task'),
      assistant(
        'msg_sub',
        [{ type: 'tool_use', id: 'toolu_sub', name: 'Read', input: {} }],
        'toolu_task',
      ),
      toolResult('toolu_sub', 'boom', true),
    ]);
    expect(out.some((o) => o.type === 'delta')).toBe(false);
    const entries = out.flatMap((o) => (o.type === 'entry' ? [o.entry] : []));
    // The call, then the call again with its tool count; nothing from inside the subagent.
    expect(entries.map((e) => [e.id, e.kind])).toEqual([
      ['toolu_task', 'tool_call'],
      ['toolu_task', 'tool_call'],
    ]);
    expect(entries[1]).toMatchObject({
      subagent: {
        agentType: 'Explore',
        description: 'Find routes',
        model: 'haiku',
        status: 'running',
        toolCount: 1,
        startedAt: '2026-01-01T00:00:10.000Z',
      },
    });
  });

  it('ends the step with the call result, or with the notification of a background run', () => {
    const call = assistant('msg_1', [
      { type: 'tool_use', id: 'toolu_a', name: 'Task', input: { description: 'Sync run' } },
      { type: 'tool_use', id: 'toolu_b', name: 'Agent', input: { description: 'Background run' } },
    ]);
    const normalizer = new SdkNormalizer(
      newId,
      null,
      () => '2026-01-01T00:01:00.000Z' as Timestamp,
    );
    const stepOf = (outs: RuntimeOutput[], id: string) =>
      outs.flatMap((o) => (o.type === 'entry' && o.entry.id === id ? [o.entry] : [])).at(-1);
    run(normalizer, [call]);
    const synced = run(normalizer, [toolResult('toolu_a', 'report', false)]);
    expect(stepOf(synced, 'toolu_a')).toMatchObject({
      result: { text: 'report' },
      subagent: { status: 'done', endedAt: '2026-01-01T00:01:00.000Z' },
    });
    const launched = run(normalizer, [
      sdk({
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_b', content: 'Launched' }],
        },
        tool_use_result: { status: 'async_launched' },
      }),
    ]);
    expect(stepOf(launched, 'toolu_b')).toMatchObject({ subagent: { status: 'running' } });
    const ended = run(normalizer, [
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 't1',
        tool_use_id: 'toolu_b',
        status: 'failed',
        usage: { total_tokens: 900, tool_uses: 4, duration_ms: 5000 },
      }),
    ]);
    expect(stepOf(ended, 'toolu_b')).toMatchObject({
      result: { text: 'Launched' },
      subagent: { status: 'failed', toolCount: 4, tokens: 900 },
    });
  });

  it('keeps a nested Agent call inside a subagent out of the transcript', () => {
    const out = run(new SdkNormalizer(newId), [
      assistant('msg_1', [{ type: 'tool_use', id: 'toolu_outer', name: 'Agent', input: {} }]),
      assistant(
        'msg_in',
        [{ type: 'tool_use', id: 'toolu_inner', name: 'Agent', input: {} }],
        'toolu_outer',
      ),
      assistant(
        'msg_in2',
        [{ type: 'tool_use', id: 'toolu_read', name: 'Read', input: {} }],
        'toolu_inner',
      ),
      toolResult('toolu_inner', 'inner report'),
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 't',
        tool_use_id: 'toolu_inner',
        status: 'completed',
      }),
    ]);
    const ids = out.flatMap((o) => (o.type === 'entry' ? [o.entry.id] : []));
    expect(ids.every((id) => id === 'toolu_outer')).toBe(true);
  });

  it('closes a run whose notification came before its call, and shows stopped as done', () => {
    const normalizer = new SdkNormalizer(
      newId,
      null,
      () => '2026-01-01T00:00:00.000Z' as Timestamp,
    );
    const early = run(normalizer, [
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 't',
        tool_use_id: 'toolu_late',
        status: 'stopped',
        reason: 'unfinished_at_resume',
      }),
    ]);
    expect(early.some((o) => o.type === 'entry')).toBe(false);
    const later = run(normalizer, [
      assistant('msg_1', [{ type: 'tool_use', id: 'toolu_late', name: 'Agent', input: {} }]),
    ]);
    expect(later.find((o) => o.type === 'entry')).toMatchObject({
      entry: { subagent: { status: 'done', endedAt: '2026-01-01T00:00:00.000Z' } },
    });
  });

  it('takes a background failure from the notification line of a session file', () => {
    const normalizer = new SdkNormalizer(newId, null, () => null);
    normalizer.pushFileLine({
      uuid: 'u1',
      type: 'assistant',
      message: {
        id: 'msg_9',
        content: [{ type: 'tool_use', id: 'toolu_bg', name: 'Agent', input: {} }],
      },
    });
    const out = normalizer.pushFileLine({
      uuid: 'u2',
      type: 'user',
      origin: { kind: 'task-notification' },
      message: {
        role: 'user',
        content:
          '<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_bg</tool-use-id>\n<status>failed</status>\n</task-notification>',
      },
    });
    expect(out[0]).toMatchObject({ entry: { id: 'toolu_bg', subagent: { status: 'failed' } } });
  });

  it('uses the totals of a foreground result, and does not end a remote launch', () => {
    const normalizer = new SdkNormalizer(newId);
    run(normalizer, [
      assistant('msg_1', [
        { type: 'tool_use', id: 'toolu_fg', name: 'Agent', input: {} },
        { type: 'tool_use', id: 'toolu_rm', name: 'Agent', input: {} },
      ]),
    ]);
    const reply = (id: string, toolUseResult: unknown) =>
      sdk({
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }],
        },
        tool_use_result: toolUseResult,
      });
    const fg = run(normalizer, [reply('toolu_fg', { totalTokens: 1234, totalToolUseCount: 7 })]);
    expect(fg[0]).toMatchObject({
      entry: { subagent: { status: 'done', tokens: 1234, toolCount: 7 } },
    });
    const rm = run(normalizer, [reply('toolu_rm', { status: 'remote_launched' })]);
    expect(rm[0]).toMatchObject({ entry: { subagent: { status: 'running' } } });
  });

  it('hides the lines of a model change the SDK made, and shows a command typed in the CLI', () => {
    // As Claude Code writes `setModel`: a caveat, the command, its output (trimmed).
    const modelChange = (entrypoint: string, n: string) => {
      const line = (uuid: string, parentUuid: string, content: string, extra = {}) => ({
        type: 'user',
        uuid,
        parentUuid,
        entrypoint,
        message: { role: 'user', content },
        ...extra,
      });
      return [
        line(
          `caveat-${n}`,
          `before-${n}`,
          '<local-command-caveat>The command below was run directly in Claude Code, not sent to you as a request, and its output goes straight to the user.</local-command-caveat>',
          { isMeta: true },
        ),
        line(
          `cmd-${n}`,
          `caveat-${n}`,
          '<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args>opus</command-args>',
        ),
        line(
          `out-${n}`,
          `cmd-${n}`,
          '<local-command-stdout>Set model to `opus (claude-opus-5-5)`</local-command-stdout>',
        ),
        line(`next-${n}`, `out-${n}`, 'i changed to opus'),
      ];
    };
    const shown = (entrypoint: string) => {
      const normalizer = new SdkNormalizer(newId, null, () => null);
      return modelChange(entrypoint, entrypoint)
        .flatMap((l) => normalizer.pushFileLine(l))
        .map((o) => (o.type === 'user_text' ? o.blocks : o.type));
    };
    expect(shown('sdk-ts')).toEqual([['i changed to opus']]);
    expect(shown('cli')).toEqual([['/model opus'], ['i changed to opus']]);
  });

  it('gives Agent calls read from a session file a step line from the call alone', () => {
    const normalizer = new SdkNormalizer(newId, null, () => null);
    const out = normalizer.pushFileLine({
      uuid: 'u1',
      type: 'assistant',
      message: {
        id: 'msg_9',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_f',
            name: 'Agent',
            input: { subagent_type: 'reviewer', description: 'Review it' },
          },
        ],
      },
    });
    expect(out[0]).toMatchObject({
      entry: { subagent: { agentType: 'reviewer', status: 'running', startedAt: null } },
    });
    const done = normalizer.pushFileLine({
      uuid: 'u2',
      type: 'user',
      toolUseResult: { status: 'completed' },
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_f', content: 'ok' }],
      },
    });
    expect(done[0]).toMatchObject({ entry: { subagent: { status: 'done' } } });
  });

  it('reports each turn its share of the running totals, counting from a resumed baseline', () => {
    const baseline = {
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 1,
    };
    const resumed = new SdkNormalizer(newId, baseline);
    const turns = run(resumed, [
      result({ input: 1050, output: 120, cost: 1.5 }),
      result({ input: 1100, output: 125, cost: 1.75 }),
    ]).flatMap((o) => (o.type === 'turn_end' ? [o.entry] : []));
    expect(turns.map((t) => [t.usage.inputTokens, t.usage.outputTokens, t.costUsd])).toEqual([
      [50, 20, 0.5],
      [50, 5, 0.25],
    ]);

    // A resumed session that starts its totals from zero.
    const fresh = new SdkNormalizer(newId, baseline);
    const [, first] = run(fresh, [result({ input: 30, output: 3, cost: 0.1 })]);
    expect(first).toMatchObject({ entry: { usage: { inputTokens: 30 }, costUsd: 0.1 } });
  });

  it('marks failed turns with their errors', () => {
    const [, out] = run(new SdkNormalizer(newId), [
      result(
        { input: 1, output: 0, cost: 0 },
        { subtype: 'error_during_execution', is_error: true, errors: ['API overloaded'] },
      ),
    ]);
    expect(out).toMatchObject({
      type: 'turn_end',
      entry: { isError: true, error: 'API overloaded' },
    });
  });

  it('reports background tasks starting and ending, ignoring ambient ones', () => {
    const n = new SdkNormalizer(newId);
    const out = run(n, [
      sdk({ type: 'system', subtype: 'task_started', task_id: 't1', description: 'x' }),
      sdk({ type: 'system', subtype: 'task_started', task_id: 't2', ambient: true }),
      sdk({ type: 'system', subtype: 'task_started', task_id: 't3', skip_transcript: true }),
      sdk({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'failed' }),
      sdk({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: [
          { task_id: 't4', task_type: 'local_bash', description: 'pnpm check' },
          { task_id: 't5', task_type: 'local_agent', description: 'watch', ambient: true },
        ],
      }),
    ]).filter((o) => o.type === 'task' || o.type === 'tasks');
    expect(out).toEqual([
      {
        type: 'task',
        taskId: 't1',
        running: true,
        detail: { taskId: 't1', kind: 'other', description: 'x', toolUseId: null },
      },
      { type: 'task', taskId: 't1', running: false },
      {
        type: 'tasks',
        taskIds: ['t4'],
        details: [{ taskId: 't4', kind: 'shell', description: 'pnpm check', toolUseId: null }],
      },
    ]);
  });

  it("reports a sub-agent's progress", () => {
    const n = new SdkNormalizer(newId);
    const out = run(n, [
      sdk({
        type: 'system',
        subtype: 'task_progress',
        task_id: 't1',
        description: 'x',
        usage: { total_tokens: 10, tool_uses: 4, duration_ms: 1 },
        last_tool_name: 'Bash',
        summary: 'Running the tests',
      }),
      sdk({
        type: 'system',
        subtype: 'task_progress',
        task_id: 't2',
        description: 'y',
        usage: { total_tokens: 10, tool_uses: 0, duration_ms: 1 },
      }),
    ]).filter((o) => o.type === 'task_progress');
    expect(out).toEqual([
      {
        type: 'task_progress',
        taskId: 't1',
        progress: { summary: 'Running the tests', lastToolName: 'Bash', toolUses: 4 },
      },
      {
        type: 'task_progress',
        taskId: 't2',
        progress: { summary: '', lastToolName: null, toolUses: 0 },
      },
    ]);
  });

  it('reports when the session starts and stops working', () => {
    const n = new SdkNormalizer(newId);
    const out = run(n, [
      sdk({ type: 'system', subtype: 'session_state_changed', state: 'running' }),
      sdk({ type: 'system', subtype: 'session_state_changed', state: 'requires_action' }),
      sdk({ type: 'system', subtype: 'session_state_changed', state: 'idle' }),
    ]).filter((o) => o.type === 'busy');
    expect(out).toEqual([
      { type: 'busy', busy: true },
      { type: 'busy', busy: true },
      { type: 'busy', busy: false },
    ]);
  });

  it('reports the note on thinking from another organization apart from other warnings', () => {
    const out = run(new SdkNormalizer(newId), [
      sdk({
        type: 'system',
        subtype: 'informational',
        level: 'warning',
        content:
          "Claude can't use thinking from another organization\nClaude's earlier thinking was written while you were signed in to another organization.",
      }),
      sdk({ type: 'system', subtype: 'informational', level: 'warning', content: 'Other trouble' }),
    ]);
    expect(out.filter((o) => o.type === 'thinking_unavailable')).toHaveLength(1);
    expect(out.filter((o) => o.type === 'entry').map((o) => o.entry)).toMatchObject([
      { kind: 'notice', text: 'Other trouble' },
    ]);
  });

  it('shows informational messages above info level, such as a hook blocking a prompt', () => {
    const informational = (level: string, content: string) =>
      sdk({ type: 'system', subtype: 'informational', level, content });
    const out = run(new SdkNormalizer(newId), [
      informational('info', 'transcript-only detail'),
      informational('warning', 'UserPromptSubmit operation blocked by hook:\nx'),
    ]).filter((o) => o.type === 'entry');
    expect(out.map((o) => o.entry)).toMatchObject([
      { kind: 'notice', text: 'UserPromptSubmit operation blocked by hook:\nx' },
    ]);
  });
});

describe('workflow progress', () => {
  // Real CLI events from two small workflow runs, minus ids and paths.
  const fixture = JSON.parse(
    readFileSync(new URL('./workflow-progress.fixture.json', import.meta.url), 'utf8'),
  ) as Record<'queued' | 'progress' | 'toolCalls' | 'failedNotification', Record<string, unknown>>;
  const workflowOf = (out: RuntimeOutput[]) =>
    out.flatMap((o) => (o.type === 'task_progress' ? [o.progress.workflow] : []))[0];

  it('reads agents, phases and states, and stores the final ones on the Workflow call', () => {
    const normalizer = new SdkNormalizer(newId);
    expect(workflowOf(run(normalizer, [sdk(fixture.queued)]))?.agents).toMatchObject([
      { label: 'count a', phase: 'Count', state: 'working' },
      { label: 'count b', state: 'waiting', startedAt: null },
      { label: 'count c', state: 'waiting' },
    ]);
    const mid = workflowOf(run(normalizer, [sdk(fixture.progress)]));
    expect(mid?.phases).toEqual(['Count', 'Sum']);
    expect(mid?.agents.map((a) => [a.state, a.outcome])).toEqual([
      ['done', '5'],
      ['done', '6'],
      ['working', null],
    ]);
    // A report of tool-call counts only updates the last full report.
    const calls = workflowOf(
      run(normalizer, [
        sdk({ ...fixture.toolCalls, workflow_agent_tool_calls: [{ index: 3, toolCalls: 4 }] }),
      ]),
    );
    expect(calls?.agents.map((a) => a.toolCalls)).toEqual([0, 0, 4]);

    const toolUseId = fixture.failedNotification['tool_use_id'] as string;
    run(normalizer, [
      assistant('msg_w', [{ type: 'tool_use', id: toolUseId, name: 'Workflow', input: {} }]),
      toolResult(toolUseId, 'Workflow launched in the background'),
    ]);
    const ended = run(normalizer, [sdk(fixture.failedNotification)]);
    const call = ended.flatMap((o) =>
      o.type === 'entry' && o.entry.kind === 'tool_call' ? [o.entry] : [],
    )[0];
    expect(call?.result?.text).toBe('Workflow launched in the background');
    const agents = call?.workflow?.agents ?? [];
    expect(agents).toMatchObject([
      { label: 'good', state: 'done', outcome: 'ok' },
      { label: 'bad', state: 'failed' },
      { label: 'bad schema', state: 'failed', startedAt: null },
    ]);
    expect(agents[1]?.outcome).toContain('no-such-model');
  });
});
