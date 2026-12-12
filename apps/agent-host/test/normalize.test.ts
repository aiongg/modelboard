import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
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

  it('tags subagent output with its thread and streams no subagent deltas', () => {
    const out = run(new SdkNormalizer(newId), [
      assistant('msg_1', [{ type: 'tool_use', id: 'toolu_task', name: 'Agent', input: {} }]),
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
    const entries = out.flatMap((o) => (o.type === 'entry' ? [o] : []));
    expect(entries.map((o) => [o.entry.id, o.entry.kind, o.thread])).toEqual([
      ['toolu_task', 'tool_call', undefined],
      ['msg_sub:0', 'assistant_text', 'toolu_task'],
      ['toolu_sub', 'tool_call', 'toolu_task'],
      ['toolu_sub', 'tool_call', 'toolu_task'],
    ]);
    expect(entries[3]?.entry).toMatchObject({
      parentToolUseId: 'toolu_task',
      result: { text: 'boom', isError: true },
    });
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
    ]).filter((o) => o.type === 'task');
    expect(out).toEqual([
      { type: 'task', taskId: 't1', running: true },
      { type: 'task', taskId: 't1', running: false },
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
