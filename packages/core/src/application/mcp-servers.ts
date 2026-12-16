import { mcpScopeIncludes } from '@modelboard/shared';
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
 * The servers an agent in `project` can use: those whose scope includes it. This is the one place
 * that decides scope. Names are unique across servers; if rows from before that rule share one,
 * the oldest wins, so the tools of a name never come from two servers. Disabled servers stay in
 * the list; the caller skips them.
 */
export const effectiveMcpServers = (
  servers: McpServer[],
  project: { id: ProjectId; path: string },
): McpServer[] => {
  const oldestFirst = [...servers].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  const taken = new Set<string>();
  const kept: McpServer[] = [];
  for (const server of oldestFirst) {
    if (taken.has(server.name)) continue;
    taken.add(server.name);
    if (mcpScopeIncludes(server.scope, project)) kept.push(server);
  }
  return kept.sort((a, b) => a.name.localeCompare(b.name));
};

/** OAuth tokens stay valid only while the server is the same http + oauth endpoint. */
const keepsOAuth = (existing: McpServer, input: SetMcpServerInput): boolean =>
  input.transport === 'http' &&
  input.auth === 'oauth' &&
  existing.auth === 'oauth' &&
  input.url === existing.url;

/** Built by the processes that write server rows; changes reach browsers as board events. */
export const makeMcpServerUseCases = ({
  repos,
  clock,
  boardEvents,
}: Pick<CoreDeps, 'repos' | 'clock' | 'boardEvents'>) => {
  /**
   * Records the host's last connection attempt. Writes and publishes only when the state or the
   * message changed, so a host re-checking a healthy server writes nothing. Unknown servers are
   * ignored.
   */
  const setStatus = async (status: McpServerStatus): Promise<void> => {
    const server = await repos.mcpServers.findById(status.serverId);
    if (!server) return;
    const current = await repos.mcpServerStatus.find(status.serverId);
    if (current?.state === status.state && current.message === status.message) return;
    await repos.mcpServerStatus.set(status);
    boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: null });
  };

  /** The host connects to every server in this state and writes the result. */
  const markChecking = (serverId: string): Promise<void> =>
    repos.mcpServerStatus.set({
      serverId,
      state: 'checking',
      message: null,
      checkedAt: clock.now(),
    });

  /** Points the server at another `oauth` secret, or none, and removes the one it replaces. */
  const setOAuthSecret = async (server: McpServer, secretId: string | null): Promise<void> => {
    await repos.mcpServers.upsert({ ...server, oauthSecretId: secretId, updatedAt: clock.now() });
    if (server.oauthSecretId !== null && server.oauthSecretId !== secretId) {
      await repos.secrets.remove(server.oauthSecretId);
    }
    boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: null });
  };

  return {
    /**
     * Stores or replaces the server `id`; a retry with the same input leaves the same state.
     * `oauthSecretId` is written only by the sign-in flow: the stored one is kept while the server
     * stays the same http + oauth endpoint, and removed with its secret otherwise.
     */
    async set(id: string, input: SetMcpServerInput): Promise<void> {
      const existing = await repos.mcpServers.findById(id);
      const now = clock.now();
      const oauthSecretId =
        existing?.oauthSecretId != null && keepsOAuth(existing, input)
          ? existing.oauthSecretId
          : null;
      // The unique index is missing where rows from before the rule share a name, so check here;
      // such a row can keep its own name.
      if (existing?.name !== input.name) {
        const clash = (await repos.mcpServers.list()).some(
          (s) => s.name === input.name && s.id !== id,
        );
        if (clash) throw new ConflictError('mcp server', id, 'name already used by another server');
      }
      try {
        await repos.mcpServers.upsert({
          ...input,
          oauthSecretId,
          id,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError('mcp server', id, 'name already used by another server');
        }
        throw err;
      }
      if (existing?.oauthSecretId != null && existing.oauthSecretId !== oauthSecretId) {
        await repos.secrets.remove(existing.oauthSecretId);
      }
      // The old status describes the old settings; the host checks the server and replaces it.
      await markChecking(id);
      boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: null });
    },

    /** Asks the host to connect to the server again; false for an unknown server. */
    async checkNow(id: string): Promise<boolean> {
      if (!(await repos.mcpServers.findById(id))) return false;
      await markChecking(id);
      boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: null });
      return true;
    },

    /** Deletes the server; nothing happens when it does not exist. */
    async remove(id: string): Promise<void> {
      const existing = await repos.mcpServers.findById(id);
      if (!existing) return;
      await repos.mcpServers.remove(id);
      if (existing.oauthSecretId !== null) await repos.secrets.remove(existing.oauthSecretId);
      boardEvents.publishBoard({ type: 'mcp_servers.changed', projectId: null });
    },

    get: (id: string): Promise<McpServer | undefined> => repos.mcpServers.findById(id),

    /** Every server, or with a project, the ones in effect there (none for an unknown project). */
    async list(projectId?: ProjectId): Promise<McpServer[]> {
      const all = await repos.mcpServers.list();
      if (!projectId) return all;
      const project = await repos.projects.findById(projectId);
      return project ? effectiveMcpServers(all, project) : [];
    },

    setStatus,

    /**
     * Finishes a sign-in: the server uses the `oauth` secret `secretId`, already stored, and is
     * connected. False when the server is gone or no longer an http + oauth server.
     */
    async connectOAuth(id: string, secretId: string): Promise<boolean> {
      const server = await repos.mcpServers.findById(id);
      if (server?.transport !== 'http' || server.auth !== 'oauth') return false;
      if (server.oauthSecretId !== secretId) await setOAuthSecret(server, secretId);
      await setStatus({ serverId: id, state: 'connected', message: null, checkedAt: clock.now() });
      return true;
    },

    /** Signs the server out: removes its `oauth` secret. Nothing happens for an unknown server. */
    async disconnectOAuth(id: string): Promise<void> {
      const server = await repos.mcpServers.findById(id);
      if (!server) return;
      if (server.oauthSecretId !== null) await setOAuthSecret(server, null);
      await setStatus({
        serverId: id,
        state: 'needs_sign_in',
        message: null,
        checkedAt: clock.now(),
      });
    },

    /** The status of every server the host has tried to connect to. */
    async statuses(): Promise<McpServerStatus[]> {
      return repos.mcpServerStatus.list();
    },
  };
};

export type McpServerUseCases = ReturnType<typeof makeMcpServerUseCases>;
