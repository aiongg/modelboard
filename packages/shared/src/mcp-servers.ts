import { z } from 'zod';
import { HOST_MCP_SERVER } from './host-tools.ts';
import { ProjectId } from './ids.ts';
import { AbsolutePath } from './project.ts';
import { SecretName } from './secrets.ts';
import { Timestamp } from './timestamps.ts';

/** The server's tool prefix, so a slug: lower-case letters, digits, `-` and `_`. */
export const McpServerName = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9][a-z0-9_-]*$/)
  .refine((name) => name !== HOST_MCP_SERVER, { error: "reserved for Modelboard's own tools" });
export type McpServerName = z.infer<typeof McpServerName>;

export const McpTransport = z.enum(['stdio', 'http']);
export type McpTransport = z.infer<typeof McpTransport>;

export const McpAuth = z.enum(['none', 'api_key', 'oauth']);
export type McpAuth = z.infer<typeof McpAuth>;

/** A header or env value: a literal, or a reference to a stored secret by name. */
export const McpValue = z.union([z.string().max(8192), z.object({ secret: SecretName }).strict()]);
export type McpValue = z.infer<typeof McpValue>;

/**
 * Where a server is available: every project, the listed ones, or the projects whose folder is
 * the directory or below it. Use `mcpScopeIncludes` to decide; paths compare as normalized
 * absolute paths, so `/a/craft` does not include `/a/craft-apps`.
 */
export const McpScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('projects'), projectIds: z.array(ProjectId).min(1).max(500) }),
  z.object({ kind: z.literal('folder'), path: AbsolutePath }),
]);
export type McpScope = z.infer<typeof McpScope>;

/** `path` with `.`, `..` and repeated slashes resolved and a trailing `/`; `/` stays `/`. */
export const normalizeDirectory = (path: string): string => {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.length === 0 ? '/' : `/${parts.join('/')}/`;
};

/** Whether `project` is in `scope`. A folder includes a project whose path is it or below it. */
export const mcpScopeIncludes = (
  scope: McpScope,
  project: { id: string; path: string },
): boolean => {
  switch (scope.kind) {
    case 'all':
      return true;
    case 'projects':
      return scope.projectIds.includes(project.id as ProjectId);
    case 'folder':
      return normalizeDirectory(project.path).startsWith(normalizeDirectory(scope.path));
  }
};

const McpValues = z.record(z.string().min(1).max(200), McpValue);

const McpServerFields = z.object({
  scope: McpScope,
  name: McpServerName,
  transport: McpTransport,
  /** stdio: the executable and its arguments. */
  command: z.string().min(1).max(1000).nullable().default(null),
  args: z.array(z.string().max(4096)).max(100).default([]),
  /** http: the endpoint. */
  url: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .nullable()
    .default(null),
  /** stdio: environment of the server process. */
  env: McpValues.default({}),
  /** http: headers sent with every request. */
  headers: McpValues.default({}),
  auth: McpAuth.default('none'),
  /** The `oauth` secret holding the tokens, once the server is connected. */
  oauthSecretId: z.uuid().nullable().default(null),
  enabled: z.boolean().default(true),
});

/** A stdio server needs a command and no url; an http server the reverse. */
const transportFits = (s: z.infer<typeof McpServerFields>): boolean =>
  s.transport === 'stdio'
    ? s.command !== null && s.url === null
    : s.url !== null && s.command === null;

const transportMessage = 'stdio needs `command` and no `url`; http needs `url` and no `command`';

/** OAuth is the MCP authorization flow, which only HTTP servers have. */
const authFits = (s: z.infer<typeof McpServerFields>): boolean =>
  s.auth !== 'oauth' || s.transport === 'http';

/** The body of `PUT /api/mcp-servers/:id`. */
export const SetMcpServerInput = McpServerFields.refine(transportFits, {
  error: transportMessage,
}).refine(authFits, { error: 'OAuth needs an http server' });
export type SetMcpServerInput = z.infer<typeof SetMcpServerInput>;

/** An MCP server as stored. Literal values are returned as written; secrets only by name. */
export const McpServer = McpServerFields.extend({
  id: z.uuid(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
}).refine(transportFits, { error: transportMessage });
export type McpServer = z.infer<typeof McpServer>;

/**
 * `needs_sign_in`: an OAuth server with no tokens, or whose refresh failed; Connect fixes it.
 * `checking`: the server was saved or a check was asked for, and the host has not answered yet.
 */
export const McpServerState = z.enum(['connected', 'needs_sign_in', 'error', 'checking']);
export type McpServerState = z.infer<typeof McpServerState>;

/** The host's last attempt to connect to a server. */
export const McpServerStatus = z.object({
  serverId: z.uuid(),
  state: McpServerState,
  /** Short text for the owner, e.g. the error; never holds a secret value. */
  message: z.string().max(300).nullable(),
  checkedAt: Timestamp,
});
export type McpServerStatus = z.infer<typeof McpServerStatus>;

export const McpServerListResponse = z.object({
  servers: z.array(McpServer),
  /** The status of the listed servers the host has tried to connect to. */
  statuses: z.array(McpServerStatus).default([]),
});
export type McpServerListResponse = z.infer<typeof McpServerListResponse>;

/** The body of `POST /api/mcp-servers/:id/oauth/connect`. */
export const McpOAuthConnectInput = z.object({
  /** Path of this app to come back to after sign-in, e.g. `/settings/mcp`. */
  returnTo: z
    .string()
    .max(500)
    .regex(/^\/(?!\/)/)
    .default('/settings/mcp'),
});
export type McpOAuthConnectInput = z.infer<typeof McpOAuthConnectInput>;

/** The authorization server's sign-in page; the browser navigates to it. */
export const McpOAuthConnectResponse = z.object({ authorizeUrl: z.url() });
export type McpOAuthConnectResponse = z.infer<typeof McpOAuthConnectResponse>;
