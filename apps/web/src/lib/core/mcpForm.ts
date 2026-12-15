import {
  SetMcpServerInput,
  type McpAuth,
  type McpServer,
  type McpServerStatus,
  type McpTransport,
  type McpValue,
  type ProjectId,
  type SecretMeta,
} from '@modelboard/shared';

/** What the add/edit form holds. The key itself is not part of it: it is write-only. */
export interface McpForm {
  id: string;
  projectId: ProjectId | null;
  name: string;
  transport: McpTransport;
  url: string;
  command: string;
  /** One argument per line. */
  args: string;
  auth: McpAuth;
  /** The header (http) or environment variable (stdio) that carries the key. */
  keyName: string;
  /** Send the key as `Bearer <key>`. */
  bearer: boolean;
  enabled: boolean;
}

/** The secret that holds a server's key; named by the server id so a rename keeps it. */
export const mcpSecretName = (serverId: string): string => `mcp.${serverId}`;

export const emptyMcpForm = (id: string): McpForm => ({
  id,
  projectId: null,
  name: '',
  transport: 'http',
  url: '',
  command: '',
  args: '',
  auth: 'none',
  keyName: 'Authorization',
  bearer: true,
  enabled: true,
});

const isRef = (value: McpValue, name: string): boolean =>
  typeof value === 'object' && value.secret === name;

/** The header or variable of `server` that points at its key, if it has one. */
const keyEntry = (server: McpServer): string | null => {
  const name = mcpSecretName(server.id);
  const values = server.transport === 'http' ? server.headers : server.env;
  return Object.entries(values).find(([, value]) => isRef(value, name))?.[0] ?? null;
};

export const formFromServer = (server: McpServer): McpForm => ({
  id: server.id,
  projectId: server.projectId,
  name: server.name,
  transport: server.transport,
  url: server.url ?? '',
  command: server.command ?? '',
  args: server.args.join('\n'),
  auth: server.auth,
  keyName: keyEntry(server) ?? (server.transport === 'http' ? 'Authorization' : ''),
  bearer: true,
  enabled: server.enabled,
});

/** Values of the server's header or env that are not its key, kept as written. */
const otherValues = (
  server: McpServer | undefined,
  transport: McpTransport,
): Record<string, McpValue> => {
  if (server?.transport !== transport) return {};
  const name = mcpSecretName(server.id);
  const values = transport === 'http' ? server.headers : server.env;
  return Object.fromEntries(Object.entries(values).filter(([, value]) => !isRef(value, name)));
};

/** The PUT body for the form, or the reason it is not valid. `previous` keeps other headers. */
export const buildMcpInput = (
  form: McpForm,
  previous?: McpServer,
): { input: SetMcpServerInput } | { error: string } => {
  const http = form.transport === 'http';
  const keyName = form.keyName.trim();
  if (form.auth === 'api_key' && keyName === '') {
    return { error: http ? 'Name the header that carries the key.' : 'Name the variable.' };
  }
  const reference: Record<string, McpValue> =
    form.auth === 'api_key' ? { [keyName]: { secret: mcpSecretName(form.id) } } : {};
  const others = otherValues(previous, form.transport);
  const parsed = SetMcpServerInput.safeParse({
    projectId: form.projectId,
    name: form.name.trim(),
    transport: form.transport,
    command: http ? null : form.command.trim() || null,
    args: http
      ? []
      : form.args
          .split('\n')
          .map((a) => a.trim())
          .filter((a) => a !== ''),
    url: http ? form.url.trim() || null : null,
    env: http ? {} : { ...others, ...reference },
    headers: http ? { ...others, ...reference } : {},
    auth: form.auth,
    oauthSecretId: form.auth === 'oauth' ? (previous?.oauthSecretId ?? null) : null,
    enabled: form.enabled,
  });
  if (parsed.success) return { input: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path.join('.') ?? '';
  return { error: `${field ? `${field}: ` : ''}${issue?.message ?? 'Not valid.'}` };
};

export type KeyPlan =
  /** Nothing to do to the stored key. */
  | { readonly action: 'keep' }
  /** Store `value`; `removeId` is an old key in another scope that it replaces. */
  | {
      readonly action: 'set';
      readonly id: string;
      readonly value: string;
      readonly removeId: string | null;
    }
  | { readonly action: 'delete'; readonly id: string }
  | { readonly action: 'missing'; readonly reason: string };

/**
 * What to do to a server's key when saving. `existing` is the stored key (metadata only). A
 * typed value replaces it; an empty field keeps it; a scope change cannot carry the old value
 * over, because the page never has it, so the key must be typed again.
 */
export const planKey = (
  form: Pick<McpForm, 'auth' | 'projectId' | 'bearer'>,
  typed: string,
  existing: SecretMeta | undefined,
  newId: () => string,
): KeyPlan => {
  if (form.auth !== 'api_key') {
    return existing ? { action: 'delete', id: existing.id } : { action: 'keep' };
  }
  const value = typed.trim();
  const moved = existing !== undefined && existing.projectId !== form.projectId;
  if (value === '') {
    if (existing && !moved) return { action: 'keep' };
    return {
      action: 'missing',
      reason: moved ? 'Enter the key again: the scope changed.' : 'Enter the key.',
    };
  }
  return {
    action: 'set',
    id: existing && !moved ? existing.id : newId(),
    value: form.bearer ? `Bearer ${value}` : value,
    removeId: moved ? existing.id : null,
  };
};

/** The status line of a server in the list. */
export const mcpStatusLabel = (
  server: Pick<McpServer, 'enabled' | 'auth' | 'oauthSecretId'>,
  status: Pick<McpServerStatus, 'state' | 'message'> | undefined,
): string => {
  if (!server.enabled) return 'Off';
  if (!status) {
    return server.auth === 'oauth' && server.oauthSecretId === null
      ? 'Needs sign-in'
      : 'Not used yet';
  }
  if (status.state === 'connected') return 'Connected';
  if (status.state === 'needs_sign_in') return 'Needs sign-in';
  return `Error: ${status.message ?? 'failed to connect'}`;
};

/** Whether the form differs from the saved server, so a sign-in would use stale settings. */
export const mcpFormChanged = (form: McpForm, server: McpServer): boolean => {
  const saved = formFromServer(server);
  return (Object.keys(saved) as (keyof McpForm)[]).some((key) => form[key] !== saved[key]);
};

export interface OAuthReturn {
  readonly kind: 'connected' | 'error';
  readonly message: string;
}

/** The result the API appends to the return path after a sign-in, or null. */
export const parseOAuthReturn = (search: string): OAuthReturn | null => {
  const params = new URLSearchParams(search);
  const result = params.get('oauth');
  if (result === 'connected') return { kind: 'connected', message: 'Signed in.' };
  if (result === 'error') {
    const message = params.get('message');
    return {
      kind: 'error',
      message: message === null || message === '' ? 'Sign-in failed.' : message,
    };
  }
  return null;
};

/** `search` without the sign-in result parameters. */
export const withoutOAuthReturn = (search: string): string => {
  const params = new URLSearchParams(search);
  for (const key of ['oauth', 'server', 'message']) params.delete(key);
  const rest = params.toString();
  return rest === '' ? '' : `?${rest}`;
};
