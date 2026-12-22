import type { ProxiedMcpServer } from '../tools/mcp.ts';
import type {
  AgentContext,
  AgentEntryDraft,
  AgentUsage,
  BackgroundTaskKind,
  Effort,
  EntryId,
  InternalSummarizeInput,
  InternalSummarizeResponse,
  ModelOption,
  SlashCommand,
  Timestamp,
  WorkflowProgress,
} from '@modelboard/shared';
import type { ImageMediaType, SummarizeLimits } from '@modelboard/core';
import { z } from 'zod';
import type { StopCheck, StopVerdict } from '../sessions/turn-protocol.ts';
import type { LocalSettings } from './local-settings.ts';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A transcript entry as the runtime produces it; the session manager adds agent and time. */
export type EntryContent = DistributiveOmit<AgentEntryDraft, 'agentId' | 'createdAt'>;
export type TurnResultContent = Extract<EntryContent, { kind: 'turn_result' }>;

/** What a live session reports, already mapped from the SDK's messages. */
/** What the session says about a background task as it starts. */
export interface TaskDetail {
  readonly taskId: string;
  readonly kind: BackgroundTaskKind;
  readonly description: string;
  readonly toolUseId: string | null;
}

/** What the session says about a running background task's progress. */
export interface TaskProgress {
  readonly summary: string;
  readonly lastToolName: string | null;
  readonly toolUses: number;
  /** Set for a workflow: its agents. */
  readonly workflow?: WorkflowProgress;
}

export type RuntimeOutput =
  | { type: 'session'; sessionId: string }
  /** Insert or replace the entry with this id. */
  | { type: 'entry'; entry: EntryContent }
  /** Live partial text of an entry that is still streaming. */
  | { type: 'delta'; entryId: EntryId; kind: 'text' | 'thinking'; text: string }
  /** The turn ended; its usage is this turn's share only. */
  | { type: 'turn_end'; entry: TurnResultContent }
  /** A background task (subagent, shell command, monitor) started or ended. */
  | { type: 'task'; taskId: string; running: boolean; detail?: TaskDetail }
  /** A running sub-agent reports what it is doing. */
  | { type: 'task_progress'; taskId: string; progress: TaskProgress }
  /** Every background task running now; replaces what the edges above added up to. */
  | { type: 'tasks'; taskIds: readonly string[]; details?: readonly TaskDetail[] }
  /**
   * The session started or finished working. Authoritative for when a turn is over, and the only
   * sign of a turn the session starts by itself (after a background task finished).
   */
  | { type: 'busy'; busy: boolean }
  /**
   * The main conversation starts a model request: messages a running turn takes in mid-turn are
   * in the session file by now.
   */
  | { type: 'step' }
  /** The running turn answers the prompt sent with this uuid: it started on it. */
  | { type: 'answering'; uuid: string }
  /** The account's usage limit refused a request; `resetsAt` when the limit lifts, if known. */
  | { type: 'limit'; resetsAt: Timestamp | null }
  /** The main conversation's context, as of its latest model request. */
  | { type: 'context'; usedTokens: number }
  /** Claude Code summarised the conversation to free context. */
  | { type: 'compacted'; trigger: 'manual' | 'auto' }
  /**
   * Claude Code reports that it can't use the earlier thinking, which another organization (a
   * different account) wrote. Expected after a move; the host words the notice.
   */
  | { type: 'thinking_unavailable' };

export interface PermissionAsk {
  toolName: string;
  input: Record<string, unknown>;
  /** The prompt sentence Claude Code renders, e.g. "Claude wants to read foo.txt". */
  title: string | null;
  reason: string | null;
  /** The user's own `ask` permission rule wants this prompt. */
  askRule?: boolean;
  /** The tool call asking; its entry id when it runs in the main conversation. */
  toolUseId: string | null;
  /** Set when the call comes from inside a subagent. */
  subagentId: string | null;
  /** Aborted when the turn is interrupted or the session closes. */
  signal: AbortSignal;
}

/** `updatedInput` replaces the tool's input, e.g. to carry the answers to `AskUserQuestion`. */
export type PermissionAnswer =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown> }
  | { behavior: 'deny'; message: string };

export interface ToolOutcome {
  text: string;
  isError?: boolean;
}

/** An in-process tool offered to agents, independent of the SDK's MCP types. */
export interface HostTool {
  name: string;
  description: string;
  inputShape: z.ZodRawShape;
  /** Kept in the model's prompt from the first turn instead of deferred behind tool search. */
  alwaysLoad?: boolean;
  /** Takes the arguments as the model sent them; validates them itself. */
  handler: (args: unknown) => Promise<ToolOutcome>;
}

/** A HostTool whose handler receives arguments already checked against `inputShape`. */
export const defineHostTool = <Shape extends z.ZodRawShape>(tool: {
  name: string;
  description: string;
  inputShape: Shape;
  alwaysLoad?: boolean;
  handler: (args: z.output<z.ZodObject<Shape>>) => Promise<ToolOutcome>;
}): HostTool => {
  const schema = z.object(tool.inputShape);
  return {
    name: tool.name,
    description: tool.description,
    inputShape: tool.inputShape,
    ...(tool.alwaysLoad === true && { alwaysLoad: true }),
    handler: async (args) => {
      const parsed = schema.safeParse(args);
      if (!parsed.success) return { text: z.prettifyError(parsed.error), isError: true };
      return tool.handler(parsed.data);
    },
  };
};

/**
 * Starts the notice that carries a Stop hook block's reason; the transcript stores it as a mark
 * and the web shows it as a line.
 */
export const STOP_FEEDBACK_PREFIX = 'Stop hook feedback:';

export interface SessionSpec {
  /** The project folder. */
  cwd: string;
  model: string;
  effort: Effort;
  /** Claude session to resume, or null for a new conversation. */
  resume: string | null;
  /** CLAUDE_CONFIG_DIR for the session; null inherits the host's environment. */
  configDir: string | null;
  systemPromptAppend: string;
  tools: readonly HostTool[];
  /** Upstream MCP servers the host proxies; each shows in the chat as `mcp__<name>__<tool>`. */
  mcpServers?: readonly ProxiedMcpServer[];
  /**
   * The agent's running totals when a resumed session opens. A resumed session may report totals
   * that already include earlier turns; this lets the runtime report only each turn's share.
   */
  usageBaseline: AgentUsage | null;
  canUseTool: (ask: PermissionAsk) => Promise<PermissionAnswer>;
  /** Decides whether the model may end its turn (the Stop hook); null lets every turn end. */
  onStop: ((check: StopCheck) => Promise<StopVerdict>) | null;
  /**
   * Called between a round of the main conversation's tool calls and the next model request,
   * with the tools' names; a text it returns reaches the model with their results.
   */
  afterTools: (toolNames: readonly string[]) => Promise<string | null>;
  /**
   * Null: Claude Code reads the project's local settings itself, hooks included. Set: it leaves
   * out the local setting source and the session applies these instead (no hooks).
   */
  localSettings: LocalSettings | null;
}

export interface SessionHooks {
  onOutput: (output: RuntimeOutput) => void;
  /** The session ended: `error` is null when it was closed on purpose. */
  onEnd: (error: Error | null) => void;
}

export type PromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: ImageMediaType; /** Base64. */ data: string };

/** One user message as the model receives it: plain text, or text and images in order. */
export type MessagePrompt = string | readonly PromptBlock[];

/**
 * What the user sent, as one prompt. `uuid` becomes the uuid of the prompt's line in the
 * session file.
 */
export interface UserPrompt {
  uuid: string;
  messages: readonly MessagePrompt[];
  /**
   * Sent during a running turn: the turn takes it in at its next step, where the session file
   * gets a `queued_command` attachment line naming `uuid`. A turn that ends before that leaves
   * it to run as the session's next turn: every message still queued then goes in one prompt
   * line, their texts joined in order, under the last one's uuid.
   */
  midTurn?: boolean;
}

const messageBlocks = (message: MessagePrompt): readonly PromptBlock[] =>
  typeof message === 'string' ? [{ type: 'text', text: message }] : message;

/**
 * A prompt's content: a single plain-text message goes as plain text (slash commands keep
 * working); otherwise each message's blocks, in order, so no block holds two messages.
 */
export const promptContent = (prompt: UserPrompt): string | readonly PromptBlock[] => {
  const [only] = prompt.messages;
  if (prompt.messages.length === 1 && typeof only === 'string') return only;
  return prompt.messages.flatMap(messageBlocks);
};

/** Where each message starts among `promptContent`'s blocks. */
export const messageBlockStarts = (messages: readonly MessagePrompt[]): number[] => {
  let next = 0;
  return messages.map((message) => {
    const start = next;
    next += messageBlocks(message).length;
    return start;
  });
};

/** One open conversation with Claude; each `send` starts a turn, unless it is `midTurn`. */
export interface RuntimeSession {
  send: (prompt: UserPrompt) => void;
  interrupt: () => Promise<void>;
  setModel: (model: string) => Promise<void>;
  contextUsage: () => Promise<AgentContext | null>;
  /**
   * A short title for a conversation that starts with `description`, or null when there is none.
   * Settles when the session closes.
   */
  generateTitle: (description: string) => Promise<string | null>;
  close: () => void;
}

export interface AgentRuntime {
  openSession: (spec: SessionSpec, hooks: SessionHooks) => RuntimeSession;
  /** Models the installed Claude Code offers. */
  listModels: () => Promise<ModelOption[]>;
  /** Slash commands and skills of sessions in `cwd`; `configDir` selects the Claude account. */
  listCommands: (cwd: string, configDir: string | null) => Promise<SlashCommand[]>;
  /**
   * One turn of `model` on `prompt`, with no tools and no saved session: its answer and the
   * model that gave it. Without `limits`, those of a short summary.
   */
  summarize: (
    input: InternalSummarizeInput,
    limits?: SummarizeLimits,
  ) => Promise<InternalSummarizeResponse>;
}
