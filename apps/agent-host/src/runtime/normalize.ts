import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKResultMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  AgentUsage,
  BackgroundTaskKind,
  EntryId,
  SubagentStep,
  Timestamp,
  ToolResult,
  WorkflowProgress,
} from '@modelboard/shared';
import type {
  EntryContent,
  RuntimeOutput,
  TaskDetail,
  TurnResultContent,
} from './agent-runtime.ts';
import { parseWorkflowProgress, withToolCalls } from './workflow-progress.ts';
import type { ParsedWorkflow } from './workflow-progress.ts';

type ToolCallContent = Extract<EntryContent, { kind: 'tool_call' }>;

/** The tool that starts a workflow run; its call shows the run's agents. */
const WORKFLOW_TOOL = 'Workflow';

const ZERO: AgentUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};
const USAGE_KEYS = Object.keys(ZERO) as (keyof AgentUsage)[];

/** What a model request read and wrote: the conversation's size once it is answered. */
export const contextTokens = (
  usage: SDKAssistantMessage['message']['usage'] | undefined,
): number =>
  usage === undefined
    ? 0
    : usage.input_tokens +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      usage.output_tokens;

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

/** Tool names under which Claude Code starts a sub-agent. */
export const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

const NOTIFICATION = /<tool-use-id>([^<]+)<\/tool-use-id>[\s\S]*?<status>([^<]+)<\/status>/;

/** The run a task-notification prompt line closes, with its status. */
const parseTaskNotification = (content: string): { toolUseId: string; status: string } | null => {
  if (!content.startsWith('<task-notification>')) return null;
  const match = NOTIFICATION.exec(content);
  return match?.[1] && match[2] ? { toolUseId: match[1], status: match[2] } : null;
};

/** The SDK's task types, e.g. `local_agent`, `local_bash`, `monitor_mcp`, as the chat groups them. */
const taskKind = (taskType: string | undefined): BackgroundTaskKind => {
  if (taskType === undefined) return 'other';
  if (taskType.includes('agent')) return 'agent';
  if (taskType.includes('bash') || taskType.includes('shell')) return 'shell';
  if (taskType.includes('monitor')) return 'monitor';
  return 'other';
};

const stringOr = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * The step line of an Agent call from its input and result. A result that only says the
 * sub-agent was launched in the background (`launched`) does not end the run.
 */
export const subagentStepOf = (
  input: unknown,
  result: ToolResult | null,
  startedAt: Timestamp | null,
  launched = false,
): SubagentStep => {
  const args = isRecord(input) ? input : {};
  const over = result !== null && !launched;
  return {
    agentType: stringOr(args['subagent_type']),
    description: stringOr(args['description']),
    model: stringOr(args['model']),
    status: over ? (result.isError ? 'failed' : 'done') : 'running',
    startedAt,
    endedAt: null,
    toolCount: 0,
    tokens: null,
  };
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

/** A Unix time in seconds (or, from some producers, milliseconds) as a timestamp. */
const epochTimestamp = (value: number): Timestamp =>
  new Date(value > 1e12 ? value : value * 1000).toISOString() as Timestamp;

const TOOL_USE_TYPES = new Set(['tool_use', 'server_tool_use', 'mcp_tool_use']);

/** What one line of a Claude Code session file (`<session id>.jsonl`) contributes. */
export type FileLineOutput =
  /** Insert, or replace in place, the entry with this id; `block` is its index in the line. */
  | { type: 'entry'; entry: EntryContent; block: number }
  /**
   * A prompt the user sent: per text or image block of the line, its text, or null for an image.
   * `midTurn`: a running turn took it in at a step; `uuid` is then the message's, not the line's.
   */
  | {
      type: 'user_text';
      uuid: string;
      blocks: (string | null)[];
      isString: boolean;
      midTurn: boolean;
    }
  /** Claude Code summarised the conversation so far. */
  | { type: 'compacted'; uuid: string };

/** Receives each entry the mapping produces; `thread` is the subagent's tool-use id. */
type EntrySink = (entry: EntryContent, block: number, thread: string | null) => void;

/** Part of the notice Claude Code gives when a resumed session's thinking came from another account. */
const THINKING_OTHER_ORGANIZATION = 'thinking from another organization';
const INTERRUPTED = '[Request interrupted by user';

/** Written by a session the SDK runs, not by the Claude Code CLI. */
const isSdkLine = (line: Record<string, unknown>): boolean =>
  typeof line['entrypoint'] === 'string' && line['entrypoint'].startsWith('sdk');
const COMMAND_NAME = /<command-name>([^<]*)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([^<]*)<\/command-args>/;

const LOCAL_CAVEAT = '<local-command-caveat>';
const LOCAL_OUTPUT = /<local-command-(stdout|stderr)>[\s\S]*?<\/local-command-\1>/g;

/** The text of a user line's string or text blocks. */
const lineText = (content: unknown): string | null => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  return content
    .map((b) =>
      isRecord(b) && b['type'] === 'text' && typeof b['text'] === 'string' ? b['text'] : '',
    )
    .join('');
};

/** A slash command's output, which Claude Code records as a user line of its own. */
const isLocalOutput = (text: string): boolean =>
  text.includes('<local-command-') && text.replace(LOCAL_OUTPUT, '').trim() === '';

/** A typed slash command is stored expanded into tags; show it as it was typed. */
const promptText = (text: string): string => {
  const name = COMMAND_NAME.exec(text)?.[1];
  if (name === undefined) return text;
  const args = COMMAND_ARGS.exec(text)?.[1]?.trim() ?? '';
  return args === '' ? name : `${name} ${args}`;
};

/**
 * Maps one session's SDK messages, or the lines of its session file, to transcript entries
 * and live deltas. Holds only the state the mapping needs (block positions, open tool calls,
 * usage totals); does no IO. Use one instance per source: live messages or one file.
 *
 * Entry ids: assistant blocks are `<api message id>:<block index>` (streamed deltas use the
 * same id), tool calls are their tool-use id. Claude Code writes each assistant block as its
 * own line, so counting lines per message id gives the same ids from a file as live.
 *
 * Live output from inside a subagent (`parent_tool_use_id` set) is not an entry of this
 * conversation. It only updates the `subagent` step of the Agent call that started it (tool
 * count, status); the subagent's own entries are read from its file when asked for. A session
 * file holds no subagent output: Claude Code writes that to the subagent's own file.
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
  /** Agent calls seen, latest state, so later updates (a background run ending) can reach them. */
  readonly #agentCalls = new Map<string, ToolCallContent>();
  /** Workflow calls seen, latest state, so the run's end can store its agents on the call. */
  readonly #workflowCalls = new Map<string, ToolCallContent>();
  /** The latest agent report of each running workflow, by task id. */
  readonly #workflows = new Map<string, ParsedWorkflow>();
  /** Runs a notification closed before their call was seen. */
  readonly #endedRuns = new Map<
    string,
    { status: string; usage: { total_tokens: number; tool_uses: number } | null | undefined }
  >();
  readonly #now: () => Timestamp | null;
  /** Meta lines that introduce a local command the SDK ran (a model change), by uuid. */
  readonly #sdkCaveats = new Set<string>();

  constructor(
    newId: () => string,
    usageBaseline: AgentUsage | null = null,
    now: () => Timestamp | null = () => new Date().toISOString() as Timestamp,
  ) {
    this.#newId = newId;
    this.#baseline = usageBaseline;
    this.#now = now;
  }

  push(msg: SDKMessage): RuntimeOutput[] {
    const out: RuntimeOutput[] = [];
    const emitMain = (entry: EntryContent) => {
      out.push({ type: 'entry', entry });
    };
    const sink: EntrySink = (entry, _block, thread) => {
      if (thread === null) {
        emitMain(entry);
      } else if (entry.kind === 'tool_call' && entry.result === null) {
        this.#updateStep(thread, emitMain, (step) => ({ ...step, toolCount: step.toolCount + 1 }));
      }
    };
    if (msg.session_id && msg.session_id !== this.#sessionId) {
      this.#sessionId = msg.session_id;
      out.push({ type: 'session', sessionId: msg.session_id });
    }
    // The SDK stamps a turn's first frames with the prompt the turn answers.
    if (
      (msg.type === 'stream_event' || msg.type === 'assistant') &&
      msg.parent_tool_use_id === null &&
      msg.user_message_uuid !== undefined
    ) {
      out.push({ type: 'answering', uuid: msg.user_message_uuid });
    }
    switch (msg.type) {
      case 'stream_event':
        if (msg.parent_tool_use_id === null) this.#streamEvent(msg.event, out);
        break;
      case 'assistant':
        if (msg.error === 'rate_limit' && msg.parent_tool_use_id === null) {
          out.push({ type: 'limit', resetsAt: null });
        }
        this.#assistant(msg.message.id, msg.message.content, msg.parent_tool_use_id, sink);
        if (msg.parent_tool_use_id === null) {
          const usedTokens = contextTokens(msg.message.usage);
          // A message the CLI wrote itself, such as an error, reports no tokens.
          if (usedTokens > 0) out.push({ type: 'context', usedTokens });
        }
        break;
      case 'rate_limit_event': {
        const { status, resetsAt } = msg.rate_limit_info;
        if (status === 'rejected') {
          out.push({
            type: 'limit',
            resetsAt: resetsAt === undefined ? null : epochTimestamp(resetsAt),
          });
        }
        break;
      }
      case 'user':
        if (!('isReplay' in msg)) {
          this.#toolResults(msg.message.content, sink, msg.tool_use_result);
        }
        break;
      case 'result':
        out.push({ type: 'turn_end', entry: this.#turnResult(msg) });
        break;
      case 'system':
        // Ambient tasks are housekeeping; they must not keep a session alive.
        if (msg.subtype === 'task_started' && !msg.skip_transcript && !msg.ambient) {
          const detail: TaskDetail = {
            taskId: msg.task_id,
            kind: taskKind(msg.task_type),
            description: msg.description,
            toolUseId: msg.tool_use_id ?? null,
          };
          out.push({ type: 'task', taskId: msg.task_id, running: true, detail });
          if (msg.tool_use_id !== undefined) {
            this.#updateStep(msg.tool_use_id, emitMain, (step) => ({
              ...step,
              agentType: msg.subagent_type ?? step.agentType,
              description: stringOr(msg.description) ?? step.description,
            }));
          }
        } else if (msg.subtype === 'task_progress') {
          const workflow = this.#workflowReport(msg.task_id, msg);
          out.push({
            type: 'task_progress',
            taskId: msg.task_id,
            progress: {
              summary: msg.summary ?? '',
              lastToolName: stringOr(msg.last_tool_name),
              toolUses: msg.usage.tool_uses,
              ...(workflow !== null && { workflow }),
            },
          });
        } else if (msg.subtype === 'task_notification') {
          out.push({ type: 'task', taskId: msg.task_id, running: false });
          const workflow = this.#workflowReport(msg.task_id, msg);
          this.#workflows.delete(msg.task_id);
          if (msg.tool_use_id !== undefined && workflow !== null) {
            this.#endWorkflow(msg.tool_use_id, emitMain, workflow);
          }
          if (msg.tool_use_id !== undefined) {
            this.#endRun(msg.tool_use_id, emitMain, msg.status, msg.usage);
          }
        } else if (msg.subtype === 'background_tasks_changed') {
          const details = msg.tasks
            .filter((t) => t.ambient !== true)
            .map((t): TaskDetail => ({
              taskId: t.task_id,
              kind: taskKind(t.task_type),
              description: t.description,
              toolUseId: null,
            }));
          out.push({ type: 'tasks', taskIds: details.map((t) => t.taskId), details });
        } else if (msg.subtype === 'compact_boundary') {
          out.push({ type: 'compacted', trigger: msg.compact_metadata.trigger });
        } else if (msg.subtype === 'session_state_changed') {
          // `requires_action` (a permission prompt) is part of a running turn.
          out.push({ type: 'busy', busy: msg.state !== 'idle' });
        } else if (
          msg.subtype === 'informational' &&
          msg.content.includes(THINKING_OTHER_ORGANIZATION)
        ) {
          out.push({ type: 'thinking_unavailable' });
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

  /**
   * Maps one parsed line of a session file. Only `user` and `assistant` lines with a `uuid`
   * count, and the `queued_command` attachments of prompts a running turn took in. Claude
   * Code's bookkeeping lines are skipped. User lines that the user did not type (meta lines,
   * task notifications, peer messages, interruption markers) are hidden.
   */
  pushFileLine(line: unknown): FileLineOutput[] {
    if (!isRecord(line) || typeof line['uuid'] !== 'string') return [];
    if (line['type'] === 'attachment') {
      const taken = this.#takenMidTurn(line['attachment']);
      return taken ? [taken] : [];
    }
    const message = line['message'];
    if (!isRecord(message)) return [];
    const out: FileLineOutput[] = [];
    const sink: EntrySink = (entry, block) => {
      out.push({ type: 'entry', entry, block });
    };
    if (line['type'] === 'assistant') {
      if (typeof message['id'] === 'string' && Array.isArray(message['content'])) {
        this.#assistant(message['id'], message['content'], null, sink);
      }
    } else if (line['type'] === 'user') {
      const content = message['content'];
      this.#toolResults(content, sink, line['toolUseResult']);
      const notified = typeof content === 'string' ? parseTaskNotification(content) : null;
      if (notified) {
        this.#endRun(
          notified.toolUseId,
          (entry) => {
            sink(entry, 0, null);
          },
          notified.status,
          null,
        );
      }
      const user = this.#userLine(line, content);
      if (user) out.push(user);
    }
    return out;
  }

  /** A prompt sent during a running turn, which the turn took in: keyed by the prompt's uuid. */
  #takenMidTurn(attachment: unknown): FileLineOutput | null {
    if (!isRecord(attachment) || attachment['type'] !== 'queued_command') return null;
    const uuid = attachment['source_uuid'];
    const mode = attachment['commandMode'];
    const origin = attachment['origin'];
    if (typeof uuid !== 'string' || (mode !== undefined && mode !== 'prompt')) return null;
    if (isRecord(origin) && origin['kind'] !== 'human') return null;
    return this.#promptBlocks(uuid, attachment['prompt'], true);
  }

  #userLine(line: Record<string, unknown>, content: unknown): FileLineOutput | null {
    const uuid = line['uuid'] as string;
    if (line['isCompactSummary'] === true) return { type: 'compacted', uuid };
    const text = lineText(content);
    if (line['isMeta'] === true) {
      if (text?.startsWith(LOCAL_CAVEAT) === true && isSdkLine(line)) this.#sdkCaveats.add(uuid);
      return null;
    }
    if (text !== null && isLocalOutput(text)) return null;
    // The SDK records a model change as the /model command; Modelboard shows its own notice,
    // and a command the owner sent shows from its message. One typed in Claude Code shows.
    const parent = line['parentUuid'];
    if (typeof parent === 'string' && this.#sdkCaveats.delete(parent)) return null;
    const origin = line['origin'];
    if (isRecord(origin) && origin['kind'] !== 'human') return null;
    return this.#promptBlocks(uuid, content, false);
  }

  #promptBlocks(uuid: string, content: unknown, midTurn: boolean): FileLineOutput | null {
    if (typeof content === 'string') {
      if (content.startsWith(INTERRUPTED)) return null;
      return { type: 'user_text', uuid, blocks: [promptText(content)], isString: true, midTurn };
    }
    if (!Array.isArray(content)) return null;
    const blocks: (string | null)[] = [];
    for (const block of content) {
      if (!isRecord(block)) continue;
      if (block['type'] === 'image') blocks.push(null);
      else if (block['type'] === 'text' && typeof block['text'] === 'string') {
        blocks.push(promptText(block['text']));
      }
    }
    if (blocks.every((t) => t?.startsWith(INTERRUPTED) === true)) return null;
    return { type: 'user_text', uuid, blocks, isString: false, midTurn };
  }

  #streamEvent(
    event: Extract<SDKMessage, { type: 'stream_event' }>['event'],
    out: RuntimeOutput[],
  ) {
    if (event.type === 'message_start') {
      this.#streamMessageId = event.message.id;
      out.push({ type: 'step' });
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
    emit: EntrySink,
  ) {
    const key = messageId;
    let index = this.#blockCount.get(key) ?? 0;
    for (const [block, value] of content.entries()) {
      const id = `${key}:${String(index++)}` as EntryId;
      if (!isRecord(value)) continue;
      const type = value['type'];
      if (typeof type !== 'string') continue;
      if (type === 'text') {
        const text = typeof value['text'] === 'string' ? value['text'] : '';
        if (text !== '') emit({ id, kind: 'assistant_text', text }, block, parentToolUseId);
      } else if (type === 'thinking' || type === 'redacted_thinking') {
        const text = typeof value['thinking'] === 'string' ? value['thinking'] : '';
        emit({ id, kind: 'thinking', text }, block, parentToolUseId);
      } else if (TOOL_USE_TYPES.has(type) && typeof value['id'] === 'string') {
        const name = typeof value['name'] === 'string' ? value['name'] : type;
        const input = value['input'] ?? null;
        const call: ToolCallContent = {
          id: value['id'] as EntryId,
          kind: 'tool_call',
          toolUseId: value['id'],
          name,
          input,
          parentToolUseId,
          result: null,
          subagent: SUBAGENT_TOOLS.has(name) ? subagentStepOf(input, null, this.#now()) : null,
          workflow: null,
        };
        this.#toolCalls.set(call.toolUseId, call);
        if (name === WORKFLOW_TOOL) this.#workflowCalls.set(call.toolUseId, call);
        if (call.subagent) {
          this.#agentCalls.set(call.toolUseId, call);
          // A run closed by a notification that came before its call was seen (a resumed session).
          const ended = this.#endedRuns.get(call.toolUseId);
          if (ended) this.#endRun(call.toolUseId, () => undefined, ended.status, ended.usage);
        }
        emit(this.#agentCalls.get(call.toolUseId) ?? call, block, parentToolUseId);
      } else if (type.endsWith('_tool_result') && typeof value['tool_use_id'] === 'string') {
        // Server tools (web search, code execution) answer inside the assistant message.
        this.#fillResult(value['tool_use_id'], toolResultText(value['content']), false, emit);
      }
    }
    this.#blockCount.set(key, index);
  }

  /**
   * Changes the step of the Agent call `toolUseId`, if known, and emits the call again, unless
   * a subagent made it: it is not an entry of this conversation.
   */
  #updateStep(
    toolUseId: string,
    emit: (entry: EntryContent) => void,
    change: (step: SubagentStep) => SubagentStep,
  ) {
    const call = this.#agentCalls.get(toolUseId);
    if (!call?.subagent) return;
    const updated = { ...call, subagent: change(call.subagent) };
    this.#agentCalls.set(toolUseId, updated);
    if (call.parentToolUseId === null) emit(updated);
  }

  /**
   * A workflow task's agents from this message: its full report, else the last one with the
   * tool-call counts this message updates; null for other tasks.
   */
  #workflowReport(taskId: string, msg: object): WorkflowProgress | null {
    const raw = msg as Record<string, unknown>;
    let parsed =
      parseWorkflowProgress(raw['workflow_progress'], raw['workflow_progress_omitted']) ??
      this.#workflows.get(taskId);
    if (parsed === undefined) return null;
    parsed = withToolCalls(parsed, raw['workflow_agent_tool_calls']);
    this.#workflows.set(taskId, parsed);
    return parsed.progress;
  }

  /** Stores a finished workflow's agents on its call, which shows them from then on. */
  #endWorkflow(toolUseId: string, emit: (entry: EntryContent) => void, workflow: WorkflowProgress) {
    const call = this.#workflowCalls.get(toolUseId);
    if (!call) return;
    const updated = { ...call, workflow };
    this.#workflowCalls.set(toolUseId, updated);
    if (call.parentToolUseId === null) emit(updated);
  }

  /** A run ended: by its notification, or at a resume that found it unfinished. */
  #endRun(
    toolUseId: string,
    emit: (entry: EntryContent) => void,
    status: string,
    usage: { total_tokens: number; tool_uses: number } | null | undefined,
  ) {
    if (!this.#agentCalls.has(toolUseId)) this.#endedRuns.set(toolUseId, { status, usage });
    this.#updateStep(toolUseId, emit, (step) => ({
      ...step,
      // A stopped run ended as asked; only a failure is one.
      status: status === 'failed' ? 'failed' : 'done',
      endedAt: step.endedAt ?? this.#now(),
      toolCount: Math.max(step.toolCount, usage?.tool_uses ?? 0),
      tokens: usage?.total_tokens ?? step.tokens,
    }));
  }

  #toolResults(content: unknown, emit: EntrySink, toolUseResult: unknown) {
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (!isRecord(block) || block['type'] !== 'tool_result') continue;
      const toolUseId = block['tool_use_id'];
      if (typeof toolUseId !== 'string') continue;
      const info = isRecord(toolUseResult) ? toolUseResult : {};
      const status = info['status'];
      const num = (v: unknown) => (typeof v === 'number' && v >= 0 ? Math.round(v) : null);
      this.#fillResult(
        toolUseId,
        toolResultText(block['content']),
        block['is_error'] === true,
        emit,
        status === 'async_launched' || status === 'remote_launched',
        { tokens: num(info['totalTokens']), tools: num(info['totalToolUseCount']) },
      );
    }
  }

  #fillResult(
    toolUseId: string,
    text: string,
    isError: boolean,
    emit: EntrySink,
    launched = false,
    totals: { tokens: number | null; tools: number | null } = { tokens: null, tools: null },
  ) {
    const call = this.#toolCalls.get(toolUseId);
    if (!call) return;
    this.#toolCalls.delete(toolUseId);
    const result: ToolResult = { text, isError };
    const tracked = this.#agentCalls.get(toolUseId);
    let step = tracked?.subagent ?? null;
    if (step !== null && !launched) {
      step = {
        ...step,
        status: isError ? 'failed' : 'done',
        endedAt: this.#now(),
        toolCount: Math.max(step.toolCount, totals.tools ?? 0),
        tokens: totals.tokens ?? step.tokens,
      };
    }
    const workflow = this.#workflowCalls.get(toolUseId)?.workflow ?? call.workflow;
    const filled = { ...call, result, subagent: step, workflow };
    if (tracked) this.#agentCalls.set(toolUseId, filled);
    if (this.#workflowCalls.has(toolUseId)) this.#workflowCalls.set(toolUseId, filled);
    emit(filled, 0, call.parentToolUseId);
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
