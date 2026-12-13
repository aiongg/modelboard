import type {
  Agent,
  AgentEntry,
  AgentId,
  PermissionDecisionInput,
  PermissionRequestId,
  SendMessageInput,
  UpdateAgentPatch,
} from '@modelboard/shared';

/**
 * An agent's configuration, transcript and commands. Commands go to the agent host and reject
 * with a retryable `GatewayError` while it is down.
 */
export interface AgentGateway {
  update(id: AgentId, patch: UpdateAgentPatch): Promise<Agent>;
  /** Entries with `seq > after`, oldest first, at most `ENTRIES_PAGE_MAX` per call. */
  listEntries(id: AgentId, after: number): Promise<AgentEntry[]>;
  /** The entries of the sub-agent run that tool call `toolUseId` started, oldest first. */
  listStepEntries(id: AgentId, toolUseId: string): Promise<AgentEntry[]>;
  sendMessage(id: AgentId, input: SendMessageInput): Promise<void>;
  interrupt(id: AgentId): Promise<void>;
  decide(
    id: AgentId,
    requestId: PermissionRequestId,
    input: PermissionDecisionInput,
  ): Promise<void>;
}
