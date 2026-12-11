import type { SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentUsage, EntryId, ToolResult } from '@modelboard/shared';
import type { EntryContent, RuntimeOutput, TurnResultContent } from './agent-runtime.ts';

type ToolCallContent = Extract<EntryContent, { kind: 'tool_call' }>;

const ZERO: AgentUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};
const USAGE_KEYS = Object.keys(ZERO) as (keyof AgentUsage)[];

/** Totals the SDK reports on a result: running totals for the query, across turns. */
const cumulativeUsage = (msg: SDKResultMessage): AgentUsage => {
  const models = Object.values(msg.modelUsage);
  if (models.length === 0) {
    return {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
      cacheReadTokens: msg.usage.cache_read_input_tokens,
      cacheWriteTokens: msg.usage.cache_creation_input_tokens,
      costUsd: msg.total_cost_usd,
    };
  }
  return models.reduce<AgentUsage>(
    (sum, m) => ({
      inputTokens: sum.inputTokens + m.inputTokens,
      outputTokens: sum.outputTokens + m.outputTokens,
      cacheReadTokens: sum.cacheReadTokens + m.cacheReadInputTokens,
      cacheWriteTokens: sum.cacheWriteTokens + m.cacheCreationInputTokens,
      costUsd: sum.costUsd + m.costUSD,
    }),
    ZERO,
  );
};

const atLeast = (a: AgentUsage, b: AgentUsage): boolean =>
  USAGE_KEYS.every((k) => a[k] >= b[k] - (k === 'costUsd' ? 1e-9 : 0));

const minus = (a: AgentUsage, b: AgentUsage): AgentUsage => {
  const out = { ...ZERO };
  for (const k of USAGE_KEYS) out[k] = Math.max(0, a[k] - b[k]);
  return out;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Text of a tool result's content: a string, or blocks of which only text is kept. */
export const toolResultText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content === undefined ? '' : JSON.stringify(content);
  return content
    .map((block: unknown) => {
      if (!isRecord(block)) return '';
      if (block['type'] === 'text' && typeof block['text'] === 'string') return block['text'];
      return `[${String(block['type'])}]`;
    })
    .join('\n');
};

const TOOL_USE_TYPES = new Set(['tool_use', 'server_tool_use', 'mcp_tool_use']);

/**
 * Maps one live session's SDK messages to transcript entries and live deltas. Holds only the
 * state the mapping needs (block positions, open tool calls, usage totals); does no IO.
 *
 * Entry ids: assistant blocks are `<api message id>:<block index>` (streamed deltas use the
 * same id), tool calls are their tool-use id. Text and thinking inside subagents are left out:
 * their tool calls are kept with `parentToolUseId`, and the subagent's answer arrives as the
 * parent's tool result.
 */
export class SdkNormalizer {
  readonly #newId: () => string;
  /** Blocks seen so far per API message id; the SDK delivers a message's blocks in order. */
  readonly #blockCount = new Map<string, number>();
  readonly #toolCalls = new Map<string, ToolCallContent>();
  #streamMessageId: string | null = null;
  #sessionId: string | null = null;
  #baseline: AgentUsage | null;
  #lastTotals: AgentUsage | null = null;

  constructor(newId: () => string, usageBaseline: AgentUsage | null = null) {
    this.#newId = newId;
    this.#baseline = usageBaseline;
  }

  push(msg: SDKMessage): RuntimeOutput[] {
    const out: RuntimeOutput[] = [];
    if (msg.session_id && msg.session_id !== this.#sessionId) {
      this.#sessionId = msg.session_id;
      out.push({ type: 'session', sessionId: msg.session_id });
    }
    switch (msg.type) {
      case 'stream_event':
        if (msg.parent_tool_use_id === null) this.#streamEvent(msg.event, out);
        break;
      case 'assistant':
        this.#assistant(msg.message.id, msg.message.content, msg.parent_tool_use_id, out);
        break;
      case 'user':
        if (!('isReplay' in msg)) this.#toolResults(msg.message.content, out);
        break;
      case 'result':
        out.push({ type: 'turn_end', entry: this.#turnResult(msg) });
        break;
      case 'system':
        // Ambient tasks are housekeeping; they must not keep a session alive.
        if (msg.subtype === 'task_started' && !msg.skip_transcript && !msg.ambient) {
          out.push({ type: 'task', taskId: msg.task_id, running: true });
        } else if (msg.subtype === 'task_notification') {
          out.push({ type: 'task', taskId: msg.task_id, running: false });
        } else if (msg.subtype === 'session_state_changed') {
          // `requires_action` (a permission prompt) is part of a running turn.
          out.push({ type: 'busy', busy: msg.state !== 'idle' });
        } else if (msg.subtype === 'informational' && msg.level !== 'info') {
          // E.g. a hook blocked the prompt: without this the turn ends with nothing to show.
          const id = this.#newId() as EntryId;
          out.push({ type: 'entry', entry: { id, kind: 'notice', text: msg.content } });
        }
        break;
      default:
        break;
    }
    return out;
  }

  #streamEvent(
    event: Extract<SDKMessage, { type: 'stream_event' }>['event'],
    out: RuntimeOutput[],
  ) {
    if (event.type === 'message_start') {
      this.#streamMessageId = event.message.id;
      return;
    }
    if (event.type !== 'content_block_delta' || this.#streamMessageId === null) return;
    const entryId = `${this.#streamMessageId}:${String(event.index)}` as EntryId;
    if (event.delta.type === 'text_delta' && event.delta.text !== '') {
      out.push({ type: 'delta', entryId, kind: 'text', text: event.delta.text });
    } else if (event.delta.type === 'thinking_delta' && event.delta.thinking !== '') {
      out.push({ type: 'delta', entryId, kind: 'thinking', text: event.delta.thinking });
    }
  }

  #assistant(
    messageId: string,
    content: readonly unknown[],
    parentToolUseId: string | null,
    out: RuntimeOutput[],
  ) {
    const key = messageId;
    let index = this.#blockCount.get(key) ?? 0;
    for (const block of content) {
      const id = `${key}:${String(index++)}` as EntryId;
      if (!isRecord(block)) continue;
      const type = block['type'];
      if (typeof type !== 'string') continue;
      if (type === 'text' && parentToolUseId === null) {
        const text = typeof block['text'] === 'string' ? block['text'] : '';
        if (text !== '') out.push({ type: 'entry', entry: { id, kind: 'assistant_text', text } });
      } else if (
        (type === 'thinking' || type === 'redacted_thinking') &&
        parentToolUseId === null
      ) {
        const text = typeof block['thinking'] === 'string' ? block['thinking'] : '';
        out.push({ type: 'entry', entry: { id, kind: 'thinking', text } });
      } else if (TOOL_USE_TYPES.has(type) && typeof block['id'] === 'string') {
        const call: ToolCallContent = {
          id: block['id'] as EntryId,
          kind: 'tool_call',
          toolUseId: block['id'],
          name: typeof block['name'] === 'string' ? block['name'] : type,
          input: block['input'] ?? null,
          parentToolUseId,
          result: null,
        };
        this.#toolCalls.set(call.toolUseId, call);
        out.push({ type: 'entry', entry: call });
      } else if (type.endsWith('_tool_result') && typeof block['tool_use_id'] === 'string') {
        // Server tools (web search, code execution) answer inside the assistant message.
        this.#fillResult(block['tool_use_id'], toolResultText(block['content']), false, out);
      }
    }
    this.#blockCount.set(key, index);
  }

  #toolResults(content: unknown, out: RuntimeOutput[]) {
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (!isRecord(block) || block['type'] !== 'tool_result') continue;
      const toolUseId = block['tool_use_id'];
      if (typeof toolUseId !== 'string') continue;
      this.#fillResult(
        toolUseId,
        toolResultText(block['content']),
        block['is_error'] === true,
        out,
      );
    }
  }

  #fillResult(toolUseId: string, text: string, isError: boolean, out: RuntimeOutput[]) {
    const call = this.#toolCalls.get(toolUseId);
    if (!call) return;
    this.#toolCalls.delete(toolUseId);
    const result: ToolResult = { text, isError };
    out.push({ type: 'entry', entry: { ...call, result } });
  }

  #turnResult(msg: SDKResultMessage): TurnResultContent {
    const totals = cumulativeUsage(msg);
    let previous = this.#lastTotals;
    if (previous === null) {
      // A resumed session may carry its saved totals forward; count from them only if it did.
      previous = this.#baseline !== null && atLeast(totals, this.#baseline) ? this.#baseline : ZERO;
    } else if (!atLeast(totals, previous)) {
      previous = ZERO; // the session's totals were reset (e.g. /clear)
    }
    this.#lastTotals = totals;
    const { costUsd, ...usage } = minus(totals, previous);
    let error: string | null = null;
    if (msg.subtype !== 'success') error = msg.errors.join('\n') || msg.subtype;
    else if (msg.is_error) error = msg.result || 'The turn failed';
    return {
      id: this.#newId() as EntryId,
      kind: 'turn_result',
      durationMs: msg.duration_ms,
      isError: msg.is_error || msg.subtype !== 'success',
      stopReason: msg.stop_reason,
      error,
      usage,
      costUsd,
    };
  }
}
