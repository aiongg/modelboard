import type { TranscriptReader } from '@modelboard/core';
import type {
  Agent,
  AgentEntry,
  AgentId,
  CatchupRefreshResponse,
  HostEvent,
  InternalConfigInput,
  InternalMessageInput,
  InternalPermissionInput,
  InternalSummarizeInput,
  InternalSummarizeResponse,
  ModelOption,
  RewindAgentInput,
  PermissionRequestId,
  SlashCommand,
  TaskId,
  TranscriptRetention,
} from '@modelboard/shared';

/** The agent host is down or unreachable; the api answers 503 host_unavailable. */
export class HostUnavailableError extends Error {
  /** The message reaches browsers; low-level details (socket paths) go in `cause` for the logs. */
  constructor(message = 'The agent host is not available', options?: ErrorOptions) {
    super(message, options);
    this.name = 'HostUnavailableError';
  }
}

/** The machine the agent runs on is offline; the api answers 503 machine_unavailable. */
export class MachineUnavailableError extends HostUnavailableError {}

/**
 * The api's view of the agent host (the internal link over a unix socket). Commands and
 * transcript reads reject with HostUnavailableError when the host cannot be reached.
 */
export interface AgentHostClient extends TranscriptReader {
  sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void>;
  interrupt(agentId: AgentId): Promise<void>;
  decidePermission(
    agentId: AgentId,
    requestId: PermissionRequestId,
    input: InternalPermissionInput,
  ): Promise<void>;
  /** The agent row's model, effort or account changed. */
  reloadConfig(agentId: AgentId, input: InternalConfigInput): Promise<void>;
  /** Stops the agent: its turn ends and its worker exits. */
  stop(agentId: AgentId): Promise<void>;
  /**
   * Puts the fork's conversation in place (`Agent.forkedFrom`): its Claude session and the
   * original's marks before the message. Resolves once done; a repeat does nothing.
   */
  forkTranscript(agentId: AgentId): Promise<void>;
  /**
   * Rewinds the chat to one of the owner's messages (`Agent.rewinds`): its worker stops, and the
   * message and everything after it leave the conversation. Resolves with the agent once done.
   */
  rewind(agentId: AgentId, input: RewindAgentInput): Promise<Agent>;
  /** The agents whose process runs, on every linked computer. */
  liveAgents(): Promise<AgentId[]>;
  /** An event the api's own writes produced: a task's, to route, or `settings.changed`. */
  taskEvent(event: HostEvent): Promise<void>;
  /** The agent's transcript entries with seq above `after`, one page. */
  listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]>;
  /** The entries of the subagent run that tool call `toolUseId` started. */
  stepEntries(agentId: AgentId, toolUseId: string): Promise<AgentEntry[]>;
  /** Claude's session-file retention per account; fails when the host cannot be asked. */
  transcriptRetention(): Promise<TranscriptRetention[]>;
  listModels(): Promise<ModelOption[]>;
  /** Empty when the host cannot be asked. */
  listCommands(cwd: string, account: string | null): Promise<SlashCommand[]>;
  /** Starts a refresh of the task's catch-up; its text arrives as a `task.catchup` event. */
  catchupRefresh(taskId: TaskId): Promise<CatchupRefreshResponse>;
  /** One short model call with no tools and no saved session (GitHub summaries). */
  summarize(input: InternalSummarizeInput): Promise<InternalSummarizeResponse>;
  health(): Promise<boolean>;
  /** This computer's limit while the settings give none; null when the host cannot be asked. */
  defaultMaxRunningAgents(): Promise<number | null>;
  /** Host events, across reconnects of the underlying stream. Returns an unsubscribe function. */
  subscribe(listener: (event: HostEvent) => void): () => void;
  close(): Promise<void>;
}
