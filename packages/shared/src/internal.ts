import { z } from 'zod';
import { PermissionDecisionInput, SendMessageInput } from './api.ts';
import { MessageSource } from './agent-entry.ts';
import { WorkspaceEvent } from './events.ts';
import type { AgentId, PermissionRequestId } from './ids.ts';
import { WorkspaceId } from './ids.ts';

/**
 * Internal link between the api and the agent host: HTTP over a unix socket. Only the api
 * process calls it; browsers never see these routes.
 */
export const internalPaths = {
  agentMessages: (id: AgentId) => `/internal/agents/${id}/messages`,
  agentInterrupt: (id: AgentId) => `/internal/agents/${id}/interrupt`,
  agentPermission: (id: AgentId, requestId: PermissionRequestId) =>
    `/internal/agents/${id}/permissions/${encodeURIComponent(requestId)}`,
  /** The agent row changed (model, effort, account); the host reloads it. */
  agentConfig: (id: AgentId) => `/internal/agents/${id}/config`,
  /** The agent's window was closed. */
  /** GET: entries with seq > `after`, as ListEntriesResponse. */
  agentEntries: (id: AgentId, after?: number) =>
    after === undefined
      ? `/internal/agents/${id}/entries`
      : `/internal/agents/${id}/entries?after=${after}`,
  agentStop: (id: AgentId) => `/internal/agents/${id}/stop`,
  models: () => '/internal/models',
  events: () => '/internal/events',
  health: () => '/internal/health',
} as const;

/** POST /internal/agents/:id/messages */
export const InternalMessageInput = SendMessageInput.extend({ source: MessageSource });
export type InternalMessageInput = z.infer<typeof InternalMessageInput>;

/** POST /internal/agents/:id/permissions/:requestId */
export const InternalPermissionInput = PermissionDecisionInput;
export type InternalPermissionInput = z.infer<typeof InternalPermissionInput>;

/**
 * GET /internal/events: SSE of host events. Each carries the workspace it belongs to so the
 * api can fan it out to that workspace's browsers.
 */
export const HostEvent = z.object({ workspaceId: WorkspaceId, event: WorkspaceEvent });
export type HostEvent = z.infer<typeof HostEvent>;

export const InternalHealthResponse = z.object({ status: z.literal('ok') });
export type InternalHealthResponse = z.infer<typeof InternalHealthResponse>;
