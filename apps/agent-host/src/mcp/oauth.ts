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
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpOAuthSecret, McpOAuthTokens } from '@modelboard/core';
import type { McpServer } from '@modelboard/shared';

/** The server's tokens are gone or no longer refresh: the owner has to sign in again. */
export class NeedsSignInError extends Error {
  constructor() {
    super('needs a new sign-in');
    this.name = 'NeedsSignInError';
  }
}

export interface OAuthSessionDeps {
  tokens: Pick<McpOAuthTokens, 'read' | 'save'>;
  /** Milliseconds since the epoch. */
  now: () => number;
  /** Called once, when the session first finds it needs a new sign-in. */
  onSignInNeeded: () => void;
  /** An access token this close to expiry is refreshed before it is used. */
  refreshWindowMs?: number;
}

const bearerOf = (headers: RequestInit['headers']): string | undefined => {
  const value = new Headers(headers).get('authorization');
  return value?.startsWith('Bearer ') ? value.slice('Bearer '.length) : undefined;
};

/**
 * One OAuth server's tokens on the host, shared by its clients in every project. Refreshes run
 * one at a time: with rotating refresh tokens a second concurrent refresh would fail, so a caller
 * that finds one running waits for it and uses its result. Refreshed tokens are written back to
 * the server's `oauth` secret. Holds credentials: never log it.
 */
export class OAuthSession {
  readonly #server: Pick<McpServer, 'id' | 'projectId' | 'url'>;
  readonly #secretId: string;
  readonly #d: OAuthSessionDeps;
  #secret: Promise<McpOAuthSecret> | undefined;
  #refreshing: Promise<McpOAuthSecret> | undefined;
  #discovery: OAuthDiscoveryState | undefined;
  #signInNeeded = false;

  constructor(
    server: Pick<McpServer, 'id' | 'projectId' | 'url'>,
    secretId: string,
    deps: OAuthSessionDeps,
  ) {
    this.#server = server;
    this.#secretId = secretId;
    this.#d = deps;
  }

  get signInNeeded(): boolean {
    return this.#signInNeeded;
  }

  /** Loads the stored tokens; throws NeedsSignInError when there are none. */
  async ready(): Promise<McpOAuthSecret> {
    if (this.#signInNeeded) throw new NeedsSignInError();
    this.#secret ??= this.#d.tokens.read(this.#secretId).then((secret) => {
      if (!secret) throw this.#needSignIn();
      return secret;
    });
    return this.#secret;
  }

  /** The values to keep out of messages and logs. */
  async secrets(): Promise<string[]> {
    const secret = await this.#secret?.catch(() => undefined);
    if (!secret) return [];
    return [
      secret.tokens.access_token,
      secret.tokens.refresh_token,
      secret.client.client_secret,
    ].filter((v): v is string => typeof v === 'string');
  }

  /** The access token to send, refreshed first when it is about to expire. */
  async accessToken(): Promise<string> {
    const secret = await this.ready();
    const window = this.#d.refreshWindowMs ?? 60_000;
    if (secret.expiresAt !== null && Date.parse(secret.expiresAt) - this.#d.now() < window) {
      return (await this.#refresh()).tokens.access_token;
    }
    return secret.tokens.access_token;
  }

  /**
   * The token to retry with after the server refused `sent`: a newer one when another client
   * already refreshed, else the result of the one refresh in flight.
   */
  async refreshAfter(sent: string): Promise<string> {
    if (this.#refreshing) return (await this.#refreshing).tokens.access_token;
    const secret = await this.ready();
    if (secret.tokens.access_token !== sent) return secret.tokens.access_token;
    return (await this.#refresh()).tokens.access_token;
  }

  /**
   * For the transport's `fetch`: sends the request, and on a 401 for our token refreshes and
   * retries it once. The SDK's own 401 handling then only sees a token the refresh did not fix.
   */
  readonly fetch: FetchLike = async (url, init) => {
    const response = await fetch(url, init);
    if (response.status !== 401) return response;
    const sent = bearerOf(init?.headers);
    if (sent === undefined) return response;
    const token = await this.refreshAfter(sent);
    await response.body?.cancel();
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };

  /**
   * For the transport: supplies the access token. It offers no refresh token, so the SDK never
   * refreshes on its own; `fetch` does, one refresh at a time. The SDK starts its own
   * authorization (which begins with `discoveryState`) only when a token was refused after
   * that, so any step of it means the owner has to sign in again.
   */
  readonly provider: OAuthClientProvider = {
    redirectUrl: undefined,
    clientMetadata: { redirect_uris: [] },
    clientInformation: async () => (await this.ready()).client,
    tokens: async (): Promise<OAuthTokens> => ({
      access_token: await this.accessToken(),
      token_type: 'Bearer',
    }),
    saveTokens: () => undefined,
    discoveryState: () => {
      throw this.#needSignIn();
    },
    redirectToAuthorization: () => {
      throw this.#needSignIn();
    },
    saveCodeVerifier: () => undefined,
    codeVerifier: () => {
      throw this.#needSignIn();
    },
    prepareTokenRequest: () => {
      throw this.#needSignIn();
    },
  };

  #refresh(): Promise<McpOAuthSecret> {
    this.#refreshing ??= this.#runRefresh().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  /** Refreshes through the SDK (discovery, resource indicator, client authentication). */
  async #runRefresh(): Promise<McpOAuthSecret> {
    const secret = await this.ready();
    if (!secret.tokens.refresh_token) throw this.#needSignIn();
    // What the SDK reads and writes during the refresh.
    const held: {
      client: OAuthClientInformationMixed | undefined;
      tokens: OAuthTokens | undefined;
      received: OAuthTokens | undefined;
    } = { client: secret.client, tokens: secret.tokens, received: undefined };
    const metadata: OAuthClientMetadata = {
      client_name: 'Modelboard',
      redirect_uris: [secret.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
    const provider: OAuthClientProvider = {
      redirectUrl: secret.redirectUri,
      clientMetadata: metadata,
      clientInformation: () => held.client,
      tokens: () => held.tokens,
      saveTokens: (tokens) => {
        held.received = tokens;
      },
      // Asking for a new authorization means the refresh failed.
      redirectToAuthorization: () => undefined,
      saveCodeVerifier: () => undefined,
      codeVerifier: () => {
        throw new NeedsSignInError();
      },
      discoveryState: () => this.#discovery,
      saveDiscoveryState: (state) => {
        this.#discovery = state;
      },
      invalidateCredentials: (scope) => {
        if (scope === 'all' || scope === 'tokens') held.tokens = undefined;
        if (scope === 'all' || scope === 'client') held.client = undefined;
        if (scope === 'all' || scope === 'discovery') this.#discovery = undefined;
      },
    };
    let result;
    try {
      result = await auth(provider, { serverUrl: this.#server.url ?? '' });
    } catch {
      throw this.#needSignIn();
    }
    const { client, received } = held;
    if (result !== 'AUTHORIZED' || !received || !client) throw this.#needSignIn();
    const saved = await this.#d.tokens.save(this.#server, this.#secretId, {
      client,
      redirectUri: secret.redirectUri,
      tokens: received,
    });
    this.#secret = Promise.resolve(saved);
    return saved;
  }

  #needSignIn(): NeedsSignInError {
    if (!this.#signInNeeded) {
      this.#signInNeeded = true;
      this.#d.onSignInNeeded();
    }
    return new NeedsSignInError();
  }
}
