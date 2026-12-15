import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { effectiveMcpServers } from '@modelboard/core';
import type { McpOAuthTokens, ResolvedMcpServer } from '@modelboard/core';
import type {
  McpCallArgs,
  McpProxiedServer,
  McpProxiedTool,
  McpServer,
  McpServerStatus,
  ProjectId,
  Timestamp,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { ToolOutcome } from '../runtime/agent-runtime.ts';
import { NeedsSignInError, OAuthSession } from './oauth.ts';

/** The upstream server as the proxy uses it: one open connection. */
export interface UpstreamClient {
  tools: McpProxiedTool[];
  instructions: string | undefined;
  call: (tool: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
  close: () => Promise<void>;
}

/**
 * Opens a connection with the secrets resolved, and for an OAuth server its session. The result
 * holds credentials: never log it.
 */
export type ConnectUpstream = (
  server: McpServer,
  resolved: ResolvedMcpServer,
  oauth?: OAuthSession,
) => Promise<UpstreamClient>;

export interface McpProxyDeps {
  servers: () => Promise<McpServer[]>;
  /** The project an agent works in; its folder decides which servers are in scope. */
  project: (id: ProjectId) => Promise<{ id: ProjectId; path: string } | undefined>;
  resolve: (server: McpServer, projectId: ProjectId | null) => Promise<ResolvedMcpServer>;
  connect: ConnectUpstream;
  /** The servers whose status is `checking`: saved or asked for a check, not yet answered. */
  pendingChecks?: () => Promise<McpServer[]>;
  setStatus: (status: McpServerStatus) => Promise<void>;
  /** The `oauth` secrets of OAuth servers; without them such servers need a sign-in. */
  oauthTokens?: Pick<McpOAuthTokens, 'read' | 'save'>;
  logger: Logger;
  now: () => Timestamp;
  /** A connection with no call or listing for this long is closed. */
  idleMs?: number;
  /** After a failed connection the server is not tried again for this long. */
  retryMs?: number;
}

interface Entry {
  /** Changes when the row is edited, so an edited server reconnects. */
  version: string;
  client: Promise<UpstreamClient>;
  idle: NodeJS.Timeout | undefined;
}

const MESSAGE_MAX = 200;
const CONNECT_TIMEOUT_MS = 15_000;

/** `text` without any of the secret values, cut short for a status line. */
export const redact = (text: string, resolved: ResolvedMcpServer, more: string[] = []): string => {
  let out = text;
  for (const value of [
    ...Object.values(resolved.env),
    ...Object.values(resolved.headers),
    ...more,
  ]) {
    if (value.length >= 4) out = out.split(value).join('***');
  }
  return out.length > MESSAGE_MAX ? `${out.slice(0, MESSAGE_MAX)}…` : out;
};

/** The text of an upstream result; content that is not text is named, not carried. */
export const outcomeOf = (result: {
  content?: unknown;
  structuredContent?: unknown;
  isError?: unknown;
}): ToolOutcome => {
  const parts: string[] = [];
  if (Array.isArray(result.content)) {
    for (const block of result.content as { type?: string; text?: unknown; resource?: unknown }[]) {
      if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
      else if (
        block.type === 'resource' &&
        block.resource !== null &&
        typeof block.resource === 'object'
      ) {
        const text = (block.resource as { text?: unknown }).text;
        parts.push(typeof text === 'string' ? text : '[binary resource omitted]');
      } else parts.push(`[${block.type ?? 'unknown'} content omitted]`);
    }
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent));
  }
  return { text: parts.join('\n'), ...(result.isError === true && { isError: true }) };
};

/** Connects with the MCP SDK: stdio starts the process, http sends the headers. */
export const sdkConnect =
  (
    transportFor: (
      server: McpServer,
      resolved: ResolvedMcpServer,
      oauth?: OAuthSession,
    ) => Transport | Promise<Transport> = defaultTransport,
  ) =>
  async (
    server: McpServer,
    resolved: ResolvedMcpServer,
    oauth?: OAuthSession,
  ): Promise<UpstreamClient> => {
    const client = new Client({ name: 'modelboard', version: '1' });
    try {
      await client.connect(await transportFor(server, resolved, oauth), {
        timeout: CONNECT_TIMEOUT_MS,
      });
      const tools: McpProxiedTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor === undefined ? {} : { cursor }, {
          timeout: CONNECT_TIMEOUT_MS,
        });
        for (const t of page.tools) {
          tools.push({
            name: t.name,
            description: t.description ?? '',
            inputSchema: t.inputSchema,
            ...(t.annotations !== undefined && { annotations: t.annotations }),
          });
        }
        cursor = page.nextCursor;
      } while (cursor !== undefined);
      return {
        tools,
        instructions: client.getInstructions(),
        call: async (tool, args) =>
          outcomeOf(
            (await client.callTool({ name: tool, arguments: args }, undefined, {
              timeout: 110_000,
            })) as Parameters<typeof outcomeOf>[0],
          ),
        close: () => client.close(),
      };
    } catch (err) {
      await client.close().catch(() => undefined);
      throw err;
    }
  };

function defaultTransport(
  server: McpServer,
  resolved: ResolvedMcpServer,
  oauth?: OAuthSession,
): Transport {
  if (server.transport === 'stdio') {
    return new StdioClientTransport({
      command: server.command ?? '',
      args: server.args,
      env: resolved.env,
      stderr: 'ignore',
    });
  }
  return new StreamableHTTPClientTransport(new URL(server.url ?? ''), {
    requestInit: { headers: resolved.headers },
    ...(oauth && { authProvider: oauth.provider, fetch: oauth.fetch }),
  });
}

/**
 * The agent host's connections to the MCP servers the owner configured. One client per server and
 * project (the project decides which secrets a reference resolves to), opened when an agent first
 * needs it and closed after `idleMs`. Agents never get a credential: they see tool definitions and
 * results only.
 */
export class McpProxy {
  readonly #d: McpProxyDeps;
  readonly #entries = new Map<string, Entry>();
  /** When a connection last failed, and the row version it failed with: an edit retries at once. */
  readonly #failedAt = new Map<string, { at: number; version: string }>();
  /** By server id: one OAuth session per row version, shared by the server's clients. */
  readonly #checking = new Set<string>();
  #checkTimer: NodeJS.Timeout | undefined;
  readonly #oauth = new Map<string, { version: string; session: OAuthSession }>();

  constructor(deps: McpProxyDeps) {
    this.#d = deps;
  }

  /** The tools of every enabled server in effect for `projectId`; a server that fails is left out. */
  async toolsFor(projectId: ProjectId): Promise<McpProxiedServer[]> {
    const servers = await this.#inEffect(projectId);
    const opened = await Promise.all(
      servers.map(async (server): Promise<McpProxiedServer | null> => {
        const client = await this.#client(server, projectId);
        if (client === null) return null;
        return {
          name: server.name,
          ...(client.instructions !== undefined && { instructions: client.instructions }),
          tools: client.tools,
        };
      }),
    );
    return opened.filter((s): s is McpProxiedServer => s !== null);
  }

  /** Forwards one call; failures come back as an error result the model can read. */
  async call(projectId: ProjectId, args: McpCallArgs): Promise<ToolOutcome> {
    const server = (await this.#inEffect(projectId)).find((s) => s.name === args.server);
    if (!server) return { text: `No MCP server named ${args.server} is available.`, isError: true };
    const client = await this.#client(server, projectId);
    if (client === null) {
      return { text: `The MCP server ${args.server} is not connected.`, isError: true };
    }
    try {
      return await client.call(args.tool, args.arguments);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.#d.logger.warn({ server: server.name, tool: args.tool, message }, 'MCP call failed');
      return { text: `${args.server}/${args.tool} failed: ${message}`, isError: true };
    }
  }

  /**
   * Connects to `server` now with a fresh connection and records the result as its status (the
   * connection code reports it). The connection stays in the pool for the agents that follow.
   * Secrets are global, so no project is needed.
   */
  async check(server: McpServer): Promise<void> {
    const prefix = `${server.id}:`;
    for (const [key, entry] of this.#entries) {
      if (!key.startsWith(prefix)) continue;
      this.#entries.delete(key);
      void this.#drop(entry);
    }
    for (const key of this.#failedAt.keys()) if (key.startsWith(prefix)) this.#failedAt.delete(key);
    await this.#client(server, null);
  }

  /** Checks every server that waits for it; one check at a time per server. */
  async runChecks(): Promise<void> {
    const waiting = (await this.#d.pendingChecks?.()) ?? [];
    await Promise.all(
      waiting
        .filter((s) => !this.#checking.has(s.id))
        .map(async (server) => {
          this.#checking.add(server.id);
          try {
            await this.check(server);
          } finally {
            this.#checking.delete(server.id);
          }
        }),
    );
  }

  /** Polls for servers to check, so a saved server gets a fresh status without an agent. */
  watchChecks(everyMs = 2000): void {
    if (this.#checkTimer || !this.#d.pendingChecks) return;
    this.#checkTimer = setInterval(() => {
      this.runChecks().catch((err: unknown) => {
        this.#d.logger.warn({ err }, 'MCP status checks failed');
      });
    }, everyMs);
    this.#checkTimer.unref();
  }

  async close(): Promise<void> {
    clearInterval(this.#checkTimer);
    this.#checkTimer = undefined;
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    await Promise.all(entries.map((e) => this.#drop(e)));
  }

  async #inEffect(projectId: ProjectId): Promise<McpServer[]> {
    const project = await this.#d.project(projectId);
    if (!project) return [];
    return effectiveMcpServers(await this.#d.servers(), project).filter((s) => s.enabled);
  }

  /** The open connection, or null (logged and recorded as the server's status) when it fails. */
  async #client(server: McpServer, projectId: ProjectId | null): Promise<UpstreamClient | null> {
    const key = `${server.id}:${projectId ?? ''}`;
    const version = server.updatedAt;
    let entry = this.#entries.get(key);
    if (entry && entry.version !== version) {
      this.#entries.delete(key);
      void this.#drop(entry);
      entry = undefined;
    }
    if (!entry) {
      const failed = this.#failedAt.get(key);
      if (
        failed?.version === version &&
        Date.parse(this.#d.now()) - failed.at < (this.#d.retryMs ?? 30_000)
      )
        return null;
      const created: Entry = { version, client: this.#open(server, projectId), idle: undefined };
      entry = created;
      this.#entries.set(key, created);
      created.client.catch(() => {
        if (this.#entries.get(key) === created) this.#entries.delete(key);
      });
    }
    try {
      const client = await entry.client;
      this.#touch(key, entry);
      return client;
    } catch {
      this.#failedAt.set(key, { at: Date.parse(this.#d.now()), version });
      return null;
    }
  }

  /**
   * The OAuth session of an http + oauth server; undefined when it has no `oauth` secret. A new
   * sign-in or sign-out changes the row, so it starts a new session.
   */
  #session(server: McpServer): OAuthSession | undefined {
    if (server.oauthSecretId === null || !this.#d.oauthTokens) {
      this.#oauth.delete(server.id);
      return undefined;
    }
    const version = `${server.updatedAt}:${server.oauthSecretId}`;
    const current = this.#oauth.get(server.id);
    if (current?.version === version) return current.session;
    const session: OAuthSession = new OAuthSession(server, server.oauthSecretId, {
      tokens: this.#d.oauthTokens,
      now: () => Date.parse(this.#d.now()),
      onSignInNeeded: () => {
        if (this.#oauth.get(server.id)?.session === session) void this.#signInNeeded(server);
      },
    });
    this.#oauth.set(server.id, { version, session });
    return session;
  }

  /** Leaves the server's tools out in every project until the owner signs in again. */
  async #signInNeeded(server: McpServer): Promise<void> {
    this.#d.logger.warn({ server: server.name }, 'MCP server needs a new sign-in');
    for (const [key, entry] of this.#entries) {
      if (key.startsWith(`${server.id}:`)) {
        this.#entries.delete(key);
        void this.#drop(entry);
      }
    }
    await this.#report(server, 'needs_sign_in', null);
  }

  async #open(server: McpServer, projectId: ProjectId | null): Promise<UpstreamClient> {
    let resolved: ResolvedMcpServer = { env: {}, headers: {} };
    const oauth =
      server.transport === 'http' && server.auth === 'oauth' ? this.#session(server) : undefined;
    try {
      if (server.transport === 'http' && server.auth === 'oauth') {
        if (!oauth) throw new NeedsSignInError();
        await oauth.ready();
      }
      resolved = await this.#d.resolve(server, projectId);
      const client = await this.#d.connect(server, resolved, oauth);
      await this.#report(server, 'connected', null);
      return client;
    } catch (err) {
      if (
        server.transport === 'http' &&
        server.auth === 'oauth' &&
        (!oauth || oauth.signInNeeded)
      ) {
        await this.#report(server, 'needs_sign_in', null);
        throw new NeedsSignInError();
      }
      const message = redact(
        err instanceof Error ? err.message : String(err),
        resolved,
        (await oauth?.secrets()) ?? [],
      );
      this.#d.logger.warn({ server: server.name, message }, 'MCP server did not connect');
      await this.#report(server, 'error', message);
      throw new Error(message, { cause: err });
    }
  }

  async #report(
    server: McpServer,
    state: McpServerStatus['state'],
    message: string | null,
  ): Promise<void> {
    try {
      await this.#d.setStatus({
        serverId: server.id,
        state,
        message,
        checkedAt: this.#d.now(),
      });
    } catch (err) {
      this.#d.logger.warn({ err, server: server.name }, 'recording MCP server status failed');
    }
  }

  #touch(key: string, entry: Entry): void {
    clearTimeout(entry.idle);
    entry.idle = setTimeout(() => {
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
      void this.#drop(entry);
    }, this.#d.idleMs ?? 600_000);
    entry.idle.unref();
  }

  async #drop(entry: Entry): Promise<void> {
    clearTimeout(entry.idle);
    try {
      await (await entry.client).close();
    } catch {
      // Never opened, or already gone.
    }
  }
}
