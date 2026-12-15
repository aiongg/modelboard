import { Timestamp } from '@modelboard/shared';
import type { McpServer } from '@modelboard/shared';
import { z } from 'zod';
import type { CoreDeps } from './deps.ts';
import type { SecretUseCases } from './secrets.ts';

/** The name of a server's `oauth` secret; unique, so it never clashes in the server's scope. */
export const mcpOAuthSecretName = (serverId: string): string => `mcp-oauth.${serverId}`;

/**
 * OAuth client information as the authorization server registered it (RFC 7591). Fields the
 * client library adds, such as the issuer it was registered with, are kept.
 */
const OAuthClient = z.looseObject({
  client_id: z.string().min(1),
  client_secret: z.string().optional(),
});

/** A token response (RFC 6749 §5.1), plus any fields the client library stamps on it. */
const OAuthTokens = z.looseObject({
  access_token: z.string().min(1),
  token_type: z.string(),
  refresh_token: z.string().optional(),
  expires_in: z.number().optional(),
  scope: z.string().optional(),
});

/** The JSON value of a server's `oauth` secret. */
export const McpOAuthSecret = z.object({
  client: OAuthClient,
  /** The redirect URI the client was registered with. */
  redirectUri: z.string(),
  tokens: OAuthTokens,
  /** When the access token expires, from `expires_in` at the time it was saved; null: unknown. */
  expiresAt: Timestamp.nullable(),
});
export type McpOAuthSecret = z.infer<typeof McpOAuthSecret>;

/** What a token grant produced; `expiresAt` is computed when it is saved. */
export type McpOAuthGrant = Omit<McpOAuthSecret, 'expiresAt'>;

/**
 * Reads and writes the `oauth` secrets of MCP servers. Built by the API (sign-in) and the host
 * (refresh); the values never leave these processes.
 */
export const makeMcpOAuthTokens = ({
  repos,
  secrets,
  clock,
}: Pick<CoreDeps, 'repos' | 'clock'> & { secrets: SecretUseCases }) => ({
  /** The secret's value, or undefined when it does not exist or does not parse. */
  async read(secretId: string): Promise<McpOAuthSecret | undefined> {
    const value = await secrets.revealById(secretId);
    if (value === undefined) return undefined;
    try {
      const parsed = McpOAuthSecret.safeParse(JSON.parse(value));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  },

  /** Stores `grant` as the secret `secretId` of `server` and returns what was stored. */
  async save(
    server: Pick<McpServer, 'id' | 'projectId'>,
    secretId: string,
    grant: McpOAuthGrant,
  ): Promise<McpOAuthSecret> {
    const expiresIn = grant.tokens.expires_in;
    const stored: McpOAuthSecret = {
      ...grant,
      expiresAt:
        expiresIn === undefined
          ? null
          : (new Date(Date.parse(clock.now()) + expiresIn * 1000).toISOString() as Timestamp),
    };
    // A secret of this name left by an interrupted sign-in would make the name clash.
    const name = mcpOAuthSecretName(server.id);
    const left = await repos.secrets.findByScopeName(server.projectId, name);
    if (left && left.id !== secretId) await repos.secrets.remove(left.id);
    await secrets.set(secretId, {
      projectId: server.projectId,
      name,
      kind: 'oauth',
      value: JSON.stringify(stored),
    });
    return stored;
  },
});

export type McpOAuthTokens = ReturnType<typeof makeMcpOAuthTokens>;
