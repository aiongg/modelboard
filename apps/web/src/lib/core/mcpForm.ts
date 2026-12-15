import {
  mcpScopeIncludes,
  SetMcpServerInput,
  tildify,
  type McpAuth,
  type McpScope,
  type McpServer,
  type McpServerStatus,
  type McpTransport,
  type McpValue,
  type ProjectId,
} from '@modelboard/shared';

/** What the add/edit form holds. The key itself is not part of it: it is write-only. */
export interface McpForm {
  id: string;
  scopeKind: McpScope['kind'];
  /** The projects of the `projects` scope. */
  projectIds: ProjectId[];
  /** The directory of the `folder` scope. */
  folder: string;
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
  scopeKind: 'all',
  projectIds: [],
  folder: '',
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
  scopeKind: server.scope.kind,
  projectIds: server.scope.kind === 'projects' ? [...server.scope.projectIds] : [],
  folder: server.scope.kind === 'folder' ? server.scope.path : '',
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

/** The scope the form describes, or the reason it is not valid. */
export const scopeFromForm = (
  form: Pick<McpForm, 'scopeKind' | 'projectIds' | 'folder'>,
): { scope: McpScope } | { error: string } => {
  if (form.scopeKind === 'all') return { scope: { kind: 'all' } };
  if (form.scopeKind === 'projects') {
    return form.projectIds.length === 0
      ? { error: 'Select at least one project.' }
      : { scope: { kind: 'projects', projectIds: [...form.projectIds] } };
  }
  const path = form.folder.trim();
  if (!path.startsWith('/')) {
    return { error: 'Enter the folder as an absolute path, like /home/me/src.' };
  }
  return { scope: { kind: 'folder', path } };
};

/** The PUT body for the form, or the reason it is not valid. `previous` keeps other headers. */
export const buildMcpInput = (
  form: McpForm,
  previous?: McpServer,
): { input: SetMcpServerInput } | { error: string } => {
  const http = form.transport === 'http';
  const scoped = scopeFromForm(form);
  if ('error' in scoped) return scoped;
  const keyName = form.keyName.trim();
  if (form.auth === 'api_key' && keyName === '') {
    return { error: http ? 'Name the header that carries the key.' : 'Name the variable.' };
  }
  const reference: Record<string, McpValue> =
    form.auth === 'api_key' ? { [keyName]: { secret: mcpSecretName(form.id) } } : {};
  const others = otherValues(previous, form.transport);
  const parsed = SetMcpServerInput.safeParse({
    scope: scoped.scope,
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
  | { readonly action: 'set'; readonly id: string; readonly value: string }
  | { readonly action: 'delete'; readonly id: string }
  | { readonly action: 'missing'; readonly reason: string };

/**
 * What to do to a server's key when saving. `existing` is the stored key (metadata only). A
 * typed value replaces it; an empty field keeps it. The key is global and named by the server, so
 * changing the scope leaves it as it is.
 */
export const planKey = (
  form: Pick<McpForm, 'auth' | 'bearer'>,
  typed: string,
  existing: { id: string } | undefined,
  newId: () => string,
): KeyPlan => {
  if (form.auth !== 'api_key') {
    return existing ? { action: 'delete', id: existing.id } : { action: 'keep' };
  }
  const value = typed.trim();
  if (value === '') {
    return existing ? { action: 'keep' } : { action: 'missing', reason: 'Enter the key.' };
  }
  return {
    action: 'set',
    id: existing?.id ?? newId(),
    value: form.bearer ? `Bearer ${value}` : value,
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
  if (status.state === 'checking') return 'Checking…';
  if (status.state === 'connected') return 'Connected';
  if (status.state === 'needs_sign_in') return 'Needs sign-in';
  return `Error: ${status.message ?? 'failed to connect'}`;
};

/** Whether the form differs from the saved server, so a sign-in would use stale settings. */
export const mcpFormChanged = (form: McpForm, server: McpServer): boolean => {
  const saved = formFromServer(server);
  return (Object.keys(saved) as (keyof McpForm)[]).some(
    (key) => JSON.stringify(form[key]) !== JSON.stringify(saved[key]),
  );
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

/** `path` for a list row: `~` for the home folder, and a long path cut in the middle. */
export const shortenPath = (path: string, home: string, max = 24): string => {
  const shown = tildify(path.replace(/(?<=.)\/+$/, ''), home);
  if (shown.length <= max) return shown;
  const segments = shown.split('/').filter((s) => s !== '');
  const prefix = shown.startsWith('~') ? '~/' : '/';
  const last = segments.at(-1) ?? '';
  let tail = last;
  for (let i = segments.length - 2; i > 0; i--) {
    const next = `${segments[i] ?? ''}/${tail}`;
    if ((prefix + '…/' + next).length > max) break;
    tail = next;
  }
  return `${prefix}…/${tail}`;
};

/** Where a server applies, briefly: `All`, `CG, DS` or `~/…/craft-apps`. */
export const scopeLabel = (
  scope: McpScope,
  projectKey: (id: ProjectId) => string,
  home: string,
): string => {
  if (scope.kind === 'all') return 'All';
  if (scope.kind === 'folder') return shortenPath(scope.path, home);
  const keys = scope.projectIds.map(projectKey).sort((a, b) => a.localeCompare(b));
  return keys.length > 3 ? `${keys.slice(0, 3).join(', ')} +${keys.length - 3}` : keys.join(', ');
};

/** The projects a folder scope matches, for the line under the field. */
export const projectsInFolder = <P extends { id: string; path: string }>(
  folder: string,
  projects: readonly P[],
): P[] =>
  folder.trim().startsWith('/')
    ? projects.filter((p) => mcpScopeIncludes({ kind: 'folder', path: folder.trim() }, p))
    : [];
