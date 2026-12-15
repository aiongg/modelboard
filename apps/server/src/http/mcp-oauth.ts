import { randomBytes, randomUUID } from 'node:crypto';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
} from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import { ConflictError, NotFoundError } from '@modelboard/core';
import type { McpOAuthTokens, McpServerUseCases, SecretUseCases } from '@modelboard/core';
import type { McpServer, Timestamp } from '@modelboard/shared';
import type { Logger } from 'pino';
import { ApiHttpError } from './errors.ts';
import { diagnoseDiscovery, discoveryMessage } from './mcp-discovery.ts';

/** Where the authorization server sends the browser back to, under the instance's origin. */
export const MCP_OAUTH_CALLBACK_PATH = '/api/mcp/oauth/callback';
const DEFAULT_RETURN_TO = '/settings/mcp';
const FLOW_TTL_MS = 10 * 60_000;
const FLOWS_MAX = 100;

/** A sign-in between Connect and the callback. Holds the PKCE verifier: never log it. */
interface Flow {
  serverId: string;
  serverUrl: string;
  secretId: string;
  redirectUri: string;
  returnTo: string;
  client: OAuthClientInformationMixed | undefined;
  codeVerifier: string | undefined;
  discovery: OAuthDiscoveryState | undefined;
  expiresAt: number;
}

/** A sign-in's `state`: 32 random bytes, base64url. */
const newOAuthState = (): string => randomBytes(32).toString('base64url');

/**
 * Sign-ins waiting for their callback, by `state`. Kept in memory: a restart only means the owner
 * presses Connect again. Each state is taken once, and only within ten minutes.
 */
export class PendingOAuthFlows {
  readonly #flows = new Map<string, Flow>();
  readonly #now: () => number;
  readonly #pruner: NodeJS.Timeout;

  constructor(now: () => number = Date.now) {
    this.#now = now;
    this.#pruner = setInterval(() => {
      this.#prune();
    }, 60_000);
    this.#pruner.unref();
  }

  /** Keeps `flow` under `state` for ten minutes. */
  add(state: string, flow: Omit<Flow, 'expiresAt'>): void {
    this.#prune();
    while (this.#flows.size >= FLOWS_MAX) {
      const oldest = this.#flows.keys().next().value;
      if (oldest === undefined) break;
      this.#flows.delete(oldest);
    }
    this.#flows.set(state, { ...flow, expiresAt: this.#now() + FLOW_TTL_MS });
  }

  /** The flow of `state`, removed so it cannot be used again; undefined when unknown or expired. */
  take(state: string): Flow | undefined {
    const flow = this.#flows.get(state);
    this.#flows.delete(state);
    return flow && flow.expiresAt > this.#now() ? flow : undefined;
  }

  close(): void {
    clearInterval(this.#pruner);
    this.#flows.clear();
  }

  #prune(): void {
    const now = this.#now();
    for (const [state, flow] of this.#flows) if (flow.expiresAt <= now) this.#flows.delete(state);
  }
}

/** The SDK's view of one sign-in: registration, PKCE and discovery live in the flow. */
class FlowProvider implements OAuthClientProvider {
  authorizationUrl: URL | undefined;
  received: OAuthTokens | undefined;

  constructor(
    readonly flow: Omit<Flow, 'expiresAt'>,
    private readonly stateValue?: string,
  ) {}

  get redirectUrl(): string {
    return this.flow.redirectUri;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Modelboard',
      redirect_uris: [this.flow.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  state(): string {
    if (this.stateValue === undefined) throw new Error('no state for this flow');
    return this.stateValue;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.flow.client;
  }

  saveClientInformation(client: OAuthClientInformationMixed): void {
    this.flow.client = client;
  }

  /** None: Connect always asks the owner again, even when tokens are stored. */
  tokens(): undefined {
    return undefined;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.received = tokens;
  }

  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.flow.codeVerifier = codeVerifier;
  }

  codeVerifier(): string {
    if (this.flow.codeVerifier === undefined) throw new Error('no code verifier for this flow');
    return this.flow.codeVerifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.flow.discovery = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.flow.discovery;
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all' || scope === 'client') this.flow.client = undefined;
    if (scope === 'all' || scope === 'discovery') this.flow.discovery = undefined;
  }
}

/** `origin` when it is exactly an http(s) origin, e.g. `https://board.example`. */
const validOrigin = (origin: string | undefined): string | undefined => {
  if (!origin) return undefined;
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin
      ? origin
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * A same-origin path with the sign-in result in its query. `returnTo` was checked to start with a
 * single `/`; a path the URL parser still reads as another host falls back to the default.
 */
const resultLocation = (
  returnTo: string | undefined,
  params: Record<string, string | undefined>,
): string => {
  const base = 'http://modelboard.invalid';
  let url = new URL(returnTo ?? DEFAULT_RETURN_TO, base);
  if (url.origin !== base || url.pathname.startsWith('//')) url = new URL(DEFAULT_RETURN_TO, base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

/** A short reason for the owner: the OAuth error code at most, never a server's own text. */
const failureReason = (err: unknown): string => {
  const code = (err as { errorCode?: unknown } | null)?.errorCode;
  return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code)
    ? `Sign-in failed (${code})`
    : 'Sign-in failed';
};

const shortMessage = (err: unknown): string => {
  const text = err instanceof Error ? err.message : String(err);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
};

export interface McpOAuthDeps {
  mcpServers: McpServerUseCases;
  secrets: SecretUseCases;
  tokens: McpOAuthTokens;
  flows: PendingOAuthFlows;
  logger: Logger;
  /** Used to look at the server's discovery paths after a failed sign-in; tests replace it. */
  fetch?: typeof fetch;
}

/**
 * MCP's OAuth sign-in, run by the API for the owner: Connect starts it, the callback stores the
 * tokens as the server's `oauth` secret. The host refreshes them later; the API never does.
 */
export class McpOAuth {
  constructor(private readonly d: McpOAuthDeps) {}

  /** Starts a sign-in for an http + oauth server and returns the authorization page's URL. */
  async connect(serverId: string, returnTo: string, origin: string): Promise<string> {
    const server = await this.#oauthServer(serverId);
    const redirectUri = `${origin}${MCP_OAUTH_CALLBACK_PATH}`;
    const stored = server.oauthSecretId
      ? await this.d.tokens.read(server.oauthSecretId)
      : undefined;
    const flow: Omit<Flow, 'expiresAt'> = {
      serverId,
      serverUrl: server.url ?? '',
      secretId: server.oauthSecretId ?? randomUUID(),
      redirectUri,
      returnTo,
      // A registration is tied to its redirect URI: another origin registers again.
      client: stored?.redirectUri === redirectUri ? stored.client : undefined,
      codeVerifier: undefined,
      discovery: undefined,
    };
    const state = newOAuthState();
    const provider = new FlowProvider(flow, state);
    try {
      const result = await auth(provider, { serverUrl: flow.serverUrl });
      if (result !== 'REDIRECT' || !provider.authorizationUrl) {
        throw new Error('the authorization server did not ask for a sign-in');
      }
    } catch (err) {
      const message = shortMessage(err);
      this.d.logger.warn({ server: server.name, message }, 'MCP sign-in did not start');
      const problem = await diagnoseDiscovery(flow.serverUrl, this.d.fetch);
      if (!problem) throw new ApiHttpError('unavailable', `Could not start sign-in: ${message}`);
      const plain = discoveryMessage(problem);
      await this.d.mcpServers.setStatus({
        serverId,
        state: 'error',
        message: plain.length > 300 ? `${plain.slice(0, 299)}…` : plain,
        checkedAt: new Date().toISOString() as Timestamp,
      });
      throw new ApiHttpError('unavailable', `${plain}\n${message.slice(0, 120)}`);
    }
    // Kept once complete: the registration and PKCE verifier are in it now.
    this.d.flows.add(state, flow);
    return provider.authorizationUrl.href;
  }

  /** Finishes a sign-in from the callback's query and returns where to send the browser. */
  async callback(query: Record<string, unknown>): Promise<string> {
    const state = typeof query['state'] === 'string' ? query['state'] : '';
    const flow = state ? this.d.flows.take(state) : undefined;
    if (!flow) {
      return resultLocation(undefined, {
        oauth: 'error',
        message: 'This sign-in expired or was already used. Connect again.',
      });
    }
    const fail = (message: string) =>
      resultLocation(flow.returnTo, { oauth: 'error', server: flow.serverId, message });
    if (query['error'] !== undefined) return fail('Sign-in was refused or cancelled.');
    const code = query['code'];
    if (typeof code !== 'string' || code === '') return fail('No authorization code came back.');
    const server = await this.d.mcpServers.get(flow.serverId);
    if (server?.transport !== 'http' || server.auth !== 'oauth' || server.url !== flow.serverUrl) {
      return fail('The server changed during sign-in. Connect again.');
    }
    // A sign-in finished since this one started has already chosen the secret.
    const secretId = server.oauthSecretId ?? flow.secretId;
    const provider = new FlowProvider(flow);
    try {
      const result = await auth(provider, { serverUrl: flow.serverUrl, authorizationCode: code });
      if (result !== 'AUTHORIZED' || !provider.received || !flow.client) {
        throw new Error('no tokens');
      }
      await this.d.tokens.save(server, secretId, {
        client: flow.client,
        redirectUri: flow.redirectUri,
        tokens: provider.received,
      });
    } catch (err) {
      this.d.logger.warn(
        { server: server.name, error: err instanceof Error ? err.name : 'unknown' },
        'MCP sign-in failed',
      );
      return fail(failureReason(err));
    }
    if (!(await this.d.mcpServers.connectOAuth(server.id, secretId))) {
      await this.d.secrets.remove(secretId);
      return fail('The server changed during sign-in. Connect again.');
    }
    this.d.logger.info({ server: server.name }, 'MCP server signed in');
    return resultLocation(flow.returnTo, { oauth: 'connected', server: server.id });
  }

  /** Forgets the server's tokens; it needs a new sign-in. */
  async disconnect(serverId: string): Promise<void> {
    await this.d.mcpServers.disconnectOAuth(serverId);
  }

  async #oauthServer(serverId: string): Promise<McpServer> {
    const server = await this.d.mcpServers.get(serverId);
    if (!server) throw new NotFoundError('mcp server', serverId);
    if (server.transport !== 'http' || server.auth !== 'oauth' || !server.url) {
      throw new ConflictError('mcp server', serverId, 'sign-in needs an http server with OAuth');
    }
    return server;
  }
}

/** The origin the browser uses: its `Origin` header, else the request's own protocol and host. */
export const requestOrigin = (
  originHeader: string | undefined,
  protocol: string,
  host: string | undefined,
): string => {
  const origin = validOrigin(originHeader);
  if (origin) return origin;
  if (!host) throw new ApiHttpError('validation_failed', 'The request has no Host header');
  return `${protocol}://${host}`;
};
