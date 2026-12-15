import type {
  McpServer,
  McpServerStatus,
  McpValue,
  ProjectId,
  SetMcpServerInput,
} from '@modelboard/shared';
import { ConflictError, DomainError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';
import type { SecretUseCases } from './secrets.ts';
import { isUniqueViolation } from './unique-violation.ts';

/** A referenced secret does not exist. The message names the secret, never a value. */
export class MissingSecretError extends DomainError {
  constructor(
    readonly secretName: string,
    readonly serverName: string,
    readonly field: string,
  ) {
    super(`MCP server "${serverName}": secret "${secretName}" (${field}) is not set`);
    this.name = 'MissingSecretError';
  }
}

/** The server's `env` and `headers` with every `{ secret }` reference replaced by its value. */
export interface ResolvedMcpServer {
  env: Record<string, string>;
  headers: Record<string, string>;
}

/**
 * Resolves the secret references of `server` for an agent working in `projectId`: the project's
 * secret first, then the global one. Throws MissingSecretError for the first reference that has no
 * secret. The result holds credentials: only the host, when it connects, may hold it.
 */
export const resolveMcpServerSecrets = async (
  server: Pick<McpServer, 'name' | 'env' | 'headers'>,
  projectId: ProjectId | null,
  reveal: SecretUseCases['reveal'],
): Promise<ResolvedMcpServer> => {
  const resolve = async (
    field: 'env' | 'headers',
    values: Record<string, McpValue>,
  ): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === 'string') {
        out[key] = value;
        continue;
      }
      const secret = await reveal(projectId, value.secret);
      if (secret === undefined) {
        throw new MissingSecretError(value.secret, server.name, `${field} ${key}`);
      }
      out[key] = secret;
    }
    return out;
  };
  return {
    env: await resolve('env', server.env),
    headers: await resolve('headers', server.headers),
  };
};

/**
 * The servers an agent in a project can use: the global ones and the project's own, where a
 * project server hides the global one of the same name. Disabled servers stay in the list, so
 * a disabled project server still hides the global one; the caller skips them.
 */
export const effectiveMcpServers = (servers: McpServer[], projectId: ProjectId): McpServer[] => {
  const own = servers.filter((s) => s.projectId === projectId);
  const hidden = new Set(own.map((s) => s.name));
  return [...servers.filter((s) => s.projectId === null && !hidden.has(s.name)), ...own].sort(
    (a, b) => a.name.localeCompare(b.name),
  );
};

/** Built by the processes that write server rows; changes reach browsers as board events. */
export const makeMcpServerUseCases = ({
  repos,
  clock,
  boardEvents,
}: Pick<CoreDeps, 'repos' | 'clock' | 'boardEvents'>) => ({
  /** Stores or replaces the server `id`; a retry with the same input leaves the same state. */
  async set(id: string, input: SetMcpServerInput): Promise<void> {
    const existing = await repos.mcpServers.findById(id);
    const now = clock.now();
    try {
      await repos.mcpServers.upsert({
        ...input,
        id,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError('mcp server', id, 'name already used in this scope');
      }
      throw err;
    }
    // A server moved to another scope changes both lists.
    if (existing && existing.projectId !== input.projectId) {
      boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: existing.projectId });
    }
    boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: input.projectId });
  },

  /** Deletes the server; nothing happens when it does not exist. */
  async remove(id: string): Promise<void> {
    const existing = await repos.mcpServers.findById(id);
    if (!existing) return;
    await repos.mcpServers.remove(id);
    boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: existing.projectId });
  },

  /** Every server of every scope, or with a project, the ones in effect there. */
  async list(projectId?: ProjectId): Promise<McpServer[]> {
    const all = await repos.mcpServers.list();
    return projectId ? effectiveMcpServers(all, projectId) : all;
  },

  /**
   * Records the host's last connection attempt. Writes and publishes only when the state or the
   * message changed, so a host re-checking a healthy server writes nothing. Unknown servers are
   * ignored.
   */
  async setStatus(status: McpServerStatus): Promise<void> {
    const server = await repos.mcpServers.findById(status.serverId);
    if (!server) return;
    const current = await repos.mcpServerStatus.find(status.serverId);
    if (current?.state === status.state && current.message === status.message) return;
    await repos.mcpServerStatus.set(status);
    boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: server.projectId });
  },

  /** The status of every server the host has tried to connect to. */
  async statuses(): Promise<McpServerStatus[]> {
    return repos.mcpServerStatus.list();
  },
});

export type McpServerUseCases = ReturnType<typeof makeMcpServerUseCases>;
