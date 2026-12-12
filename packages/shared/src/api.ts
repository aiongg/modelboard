import { z } from 'zod';
import { AccountName, Agent, AgentConfigFields, AgentTitle, Effort, ModelId } from './agent.ts';
import { AgentEntry } from './agent-entry.ts';
import { Board } from './board.ts';
import { BoardItem } from './board-item.ts';
import { DirEntry, DirName, FileEntry, WorkspaceFilePath } from './fs.ts';
import { withQuery } from './history.ts';
import type {
  HistoryChunksParams,
  HistoryConversationsParams,
  HistorySearchParams,
  HistorySimilarParams,
  HistoryUsageParams,
} from './history.ts';
import type { BoardId, PermissionRequestId } from './ids.ts';
import { AgentId, ItemId, MessageId, WorkspaceId } from './ids.ts';
import { AccountQuota } from './quota.ts';
import { Account, ModelOption, Settings } from './settings.ts';
import type { UploadId } from './uploads.ts';
import { AbsolutePath, PATH_MAX, Workspace } from './workspace.ts';

/**
 * HTTP contract between web and api. Every endpoint is safe to retry: creates are idempotent
 * on the client-supplied id, PATCH carries absolute values, DELETE of a missing item succeeds.
 */
export const apiPaths = {
  health: () => '/api/health',
  authStatus: () => '/api/auth/status',
  login: () => '/api/auth/login',
  logout: () => '/api/auth/logout',
  meta: () => '/api/meta',
  machines: () => '/api/machines',
  machine: (id: MachineId) => `/api/machines/${id}`,
  pairingCodes: () => '/api/pairing-codes',
  pairMachine: () => '/api/link/pair',
  installScript: () => '/api/link/install.sh',
  releaseSource: () => '/api/link/source.tar.gz',
  hubLink: () => '/api/hub',
  fsDirs: (path?: string) =>
    path === undefined ? '/api/fs/dirs' : `/api/fs/dirs?path=${encodeURIComponent(path)}`,
  githubItems: (workspaceId: WorkspaceId, repo: string, numbers: readonly number[]) =>
    `/api/workspaces/${workspaceId}/github/items?repo=${encodeURIComponent(repo)}&numbers=${numbers.join(',')}`,
  githubDetail: (workspaceId: WorkspaceId, repo: string, number: number) =>
    `/api/workspaces/${workspaceId}/github/detail?repo=${encodeURIComponent(repo)}&number=${String(number)}`,
  githubDiff: (workspaceId: WorkspaceId, repo: string, number: number, base: string | null) =>
    withQuery(`/api/workspaces/${workspaceId}/github/diff`, {
      repo,
      number,
      base: base ?? undefined,
    }),
  githubDiffFile: (
    workspaceId: WorkspaceId,
    repo: string,
    number: number,
    base: string | null,
    path: string,
  ) =>
    withQuery(`/api/workspaces/${workspaceId}/github/diff/file`, {
      repo,
      number,
      base: base ?? undefined,
      path,
    }),
  githubSummaries: (workspaceId: WorkspaceId, repo: string, numbers: readonly number[]) =>
    `/api/workspaces/${workspaceId}/github/summaries?repo=${encodeURIComponent(repo)}&numbers=${numbers.join(',')}`,
  githubSummary: (workspaceId: WorkspaceId) => `/api/workspaces/${workspaceId}/github/summary`,
  workspaces: () => '/api/workspaces',
  workspace: (id: WorkspaceId) => `/api/workspaces/${id}`,
  workspaceBoard: (id: WorkspaceId) => `/api/workspaces/${id}/board`,
  workspaceFiles: (id: WorkspaceId, op: 'stat' | 'list' | 'content' | 'raw', path: string) =>
    `/api/workspaces/${id}/files/${op}?path=${encodeURIComponent(path)}`,
  workspaceUpload: (id: WorkspaceId, uploadId: UploadId, name: string) =>
    `/api/workspaces/${id}/uploads/${uploadId}?name=${encodeURIComponent(name)}`,
  workspaceDiff: (
    id: WorkspaceId,
    op: 'files' | 'file' | 'branches',
    query: { base?: string | null; head?: string | null; path?: string | null } = {},
  ) => {
    const params = new URLSearchParams();
    if (query.base) params.set('base', query.base);
    if (query.head) params.set('head', query.head);
    if (query.path != null) params.set('path', query.path);
    const text = params.toString();
    return `/api/workspaces/${id}/diff/${op}${text === '' ? '' : `?${text}`}`;
  },
  workspaceAllFiles: (id: WorkspaceId) => `/api/workspaces/${id}/files/all`,
  workspaceSearchFiles: (id: WorkspaceId, q: string, caseSensitive: boolean) =>
    `/api/workspaces/${id}/files/search?q=${encodeURIComponent(q)}&case=${String(caseSensitive)}`,
  workspaceCommands: (id: WorkspaceId, account: string | null) =>
    account === null
      ? `/api/workspaces/${id}/commands`
      : `/api/workspaces/${id}/commands?account=${encodeURIComponent(account)}`,
  workspaceAgents: (id: WorkspaceId) => `/api/workspaces/${id}/agents`,
  workspaceClosedChats: (id: WorkspaceId, query?: string) =>
    query === undefined || query === ''
      ? `/api/workspaces/${id}/closed-chats`
      : `/api/workspaces/${id}/closed-chats?q=${encodeURIComponent(query)}`,
  workspaceEvents: (id: WorkspaceId) => `/api/workspaces/${id}/events`,
  chatActivity: () => '/api/chats/activity',
  boardItems: (boardId: BoardId) => `/api/boards/${boardId}/items`,
  item: (id: ItemId) => `/api/items/${id}`,
  settings: () => '/api/settings',
  accounts: () => '/api/accounts',
  quota: () => '/api/quota',
  models: () => '/api/models',
  claudeAccounts: () => '/api/claude-accounts',
  claudeAccount: (name: string) => `/api/claude-accounts/${encodeURIComponent(name)}`,
  claudeAccountLogin: (name: string) => `/api/claude-accounts/${encodeURIComponent(name)}/login`,
  claudeAccountLoginCode: (name: string) =>
    `/api/claude-accounts/${encodeURIComponent(name)}/login/code`,
  claudeAccountLogout: (name: string) => `/api/claude-accounts/${encodeURIComponent(name)}/logout`,
  agent: (id: AgentId) => `/api/agents/${id}`,
  agentWindow: (id: AgentId) => `/api/agents/${id}/window`,
  agentPickup: (id: AgentId) => `/api/agents/${id}/pickup`,
  agentEntries: (id: AgentId, after?: number) =>
    after === undefined ? `/api/agents/${id}/entries` : `/api/agents/${id}/entries?after=${after}`,
  agentMessages: (id: AgentId) => `/api/agents/${id}/messages`,
  transcriptRetention: () => '/api/transcript-retention',
  agentInterrupt: (id: AgentId) => `/api/agents/${id}/interrupt`,
  historySearch: (query: HistorySearchParams) => withQuery('/api/history/search', query),
  historySimilar: (query: HistorySimilarParams) => withQuery('/api/history/similar', query),
  historyConversations: (query: HistoryConversationsParams = {}) =>
    withQuery('/api/history/conversations', query),
  historyConversation: (id: string) => `/api/history/conversations/${encodeURIComponent(id)}`,
  historyChunks: (id: string, query: HistoryChunksParams = {}) =>
    withQuery(`/api/history/conversations/${encodeURIComponent(id)}/chunks`, query),
  historyProjects: () => '/api/history/projects',
  historyAccounts: () => '/api/history/accounts',
  historyUsage: (query: HistoryUsageParams = {}) => withQuery('/api/history/usage', query),
  agentPermission: (id: AgentId, requestId: PermissionRequestId) =>
    `/api/agents/${id}/permissions/${encodeURIComponent(requestId)}`,
} as const;

/**
 * The same api path on another machine, passed through by this instance:
 * `/api/<rest>` becomes `/api/machines/<id>/<rest>`. `/api/auth/*`, `/api/machines/*`,
 * `/api/hub`, `/api/link/*` and `/api/pairing-codes` are not passed through.
 */
export const machineApiPath = (machineId: MachineId, path: string): string => {
  if (!path.startsWith('/api/')) throw new Error(`Not an api path: ${path}`);
  return `/api/machines/${machineId}/${path.slice('/api/'.length)}`;
};

/** An absolute path, or one starting with `~` for the home directory. */
export const InputPath = z
  .string()
  .trim()
  .min(1)
  .max(PATH_MAX)
  .refine((p) => p.startsWith('/') || p === '~' || p.startsWith('~/'), {
    error: 'Path must be absolute or start with ~',
  });

export const HealthResponse = z.object({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Names a machine paired with this instance (the hub gives it a UUID when it pairs). */
export const MachineId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, {
  error: 'Machine id must be lowercase letters, digits and dashes',
});
export type MachineId = z.infer<typeof MachineId>;

export const MachineName = z.string().trim().min(1).max(100);

export const MachineSummary = z.object({
  id: MachineId,
  name: z.string(),
  /** Its link to this instance is up. */
  online: z.boolean(),
  /** The release it runs, as it said when its link came up; absent while offline. */
  release: z.string().optional(),
  /**
   * Its agents may list, read and message agents on this instance (see `peer.ts`). Off until
   * the user turns it on; agents here reach it either way.
   */
  allowAgents: z.boolean().default(false),
});
export type MachineSummary = z.infer<typeof MachineSummary>;

/**
 * GET /api/machines (browser session only): the machines paired with this instance, the hub.
 * `/api/machines/<id>/<rest>` passes any request through the machine's link to its
 * `/api/<rest>`; 503 `machine_unavailable` while the link is down.
 * DELETE /api/machines/<id> → 204: forgets the machine, revokes its credential and drops its
 * link; the machine stops trying to reconnect.
 * PATCH /api/machines/<id> `{ name?, allowAgents? }` → the updated MachineSummary: renames the
 * machine or changes whether its agents may reach agents here, on this instance only; 404 for an
 * unknown id.
 */
export const UpdateMachineInput = z
  .object({ name: MachineName.optional(), allowAgents: z.boolean().optional() })
  .refine((input) => input.name !== undefined || input.allowAgents !== undefined, {
    error: 'Nothing to change',
  });
export type UpdateMachineInput = z.input<typeof UpdateMachineInput>;

export const ListMachinesResponse = z.object({ machines: z.array(MachineSummary) });
export type ListMachinesResponse = z.infer<typeof ListMachinesResponse>;

/** How long a pairing code stays valid. */
export const PAIRING_CODE_TTL_MS = 10 * 60_000;

/** A pairing code as typed: letters and digits, dashes and spaces ignored, any case. */
export const PairingCode = z
  .string()
  .max(64)
  .transform((s) => s.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[0-9A-Z]{6,32}$/, { error: 'Not a pairing code' }));

/**
 * POST /api/pairing-codes (browser session only) → 201: a one-time code that pairs one machine
 * with this instance. Codes are kept in memory: a restart voids them.
 */
export const CreatePairingCodeResponse = z.object({
  /** Shown as typed, e.g. `ABCD-EFGH-JKMN`. */
  code: z.string(),
  expiresAt: z.iso.datetime(),
});
export type CreatePairingCodeResponse = z.infer<typeof CreatePairingCodeResponse>;

/**
 * GET /api/link/install.sh (public): the installer, with this hub's address filled in. A new
 * machine runs `curl -fsSL <hub>/api/link/install.sh | sh -s -- <code>`; the script holds no
 * secret, the code arrives as its argument.
 *
 * GET /api/link/source.tar.gz (public, throttled): the source of the release this hub runs,
 * one top folder named after the release. Needs `Authorization: Bearer <credential>` of a paired
 * machine, or a pairing code in `X-Modelboard-Pairing-Code`, which this does not use up. 401
 * without either; 404 when the hub runs from a checkout (release `dev`).
 */
/**
 * POST /api/link/pair (public, throttled): a machine trades a pairing code for its id and the
 * credential that opens its link (`GET /api/link`, a WebSocket). 401 for an unknown, used or
 * expired code.
 */
export const PairMachineInput = z.object({ code: PairingCode, name: MachineName });
export type PairMachineInput = z.input<typeof PairMachineInput>;

export const PairMachineResponse = z.object({
  machineId: MachineId,
  credential: z.string().min(32),
});
export type PairMachineResponse = z.infer<typeof PairMachineResponse>;

/**
 * This instance's link to a hub, as a machine. `none`: not paired. `connecting`: dialling or
 * waiting to retry; `error` says why the last try failed. `online`: the link is up. `removed`:
 * the hub removed this machine, so it forgot the hub and stopped retrying.
 */
export const HubLinkState = z.enum(['none', 'connecting', 'online', 'removed']);
export type HubLinkState = z.infer<typeof HubLinkState>;

/** GET /api/hub (browser session only) */
export const HubLinkStatus = z.object({
  state: HubLinkState,
  /** The hub's web address; null when not paired. */
  hubUrl: z.string().nullable(),
  /** This instance's id and name on the hub; null when not paired. */
  machineId: MachineId.nullable(),
  name: z.string().nullable(),
  /** The release the hub runs, from the last time the link came up. */
  hubRelease: z.string().nullable(),
  error: z.string().nullable(),
});
export type HubLinkStatus = z.infer<typeof HubLinkStatus>;

/**
 * PUT /api/hub (browser session only) → HubLinkStatus: pairs this instance with the hub at
 * `url` (https, or http on loopback) using a code from that hub, replacing any earlier hub,
 * and connects. Repeating a request that succeeded returns the status. The hub can then run
 * commands here as the user this instance runs as.
 * DELETE /api/hub → 204: drops the link and forgets the hub; the hub forgets this machine when
 * the link is up to tell it.
 */
export const ConnectHubInput = z.object({
  url: z.url({ protocol: /^https?$/ }).max(2048),
  code: PairingCode,
  /** How the hub lists this instance; defaults to its host name. */
  name: MachineName.optional(),
});
export type ConnectHubInput = z.input<typeof ConnectHubInput>;

/** GET /api/auth/status (public) */
export const AuthStatusResponse = z.object({
  /** False until the owner has set a password; every protected route then answers 503. */
  configured: z.boolean(),
  authenticated: z.boolean(),
});
export type AuthStatusResponse = z.infer<typeof AuthStatusResponse>;

/** POST /api/auth/login (public) → 204 with the session cookie, 401 on a wrong password. */
export const LoginInput = z.object({ password: z.string().min(1).max(1024) });
export type LoginInput = z.infer<typeof LoginInput>;

/** Shown when no password is set; the owner runs it in a terminal on the box. */
export const SET_PASSWORD_COMMAND = 'pnpm --filter @modelboard/server password';

/** GET /api/meta */
export const MetaResponse = z.object({ homeDir: AbsolutePath, version: z.string() });
export type MetaResponse = z.infer<typeof MetaResponse>;

/** GET /api/fs/dirs?path= (defaults to the home directory) */
export const ListDirsQuery = z.object({ path: InputPath.optional() });
export type ListDirsQuery = z.infer<typeof ListDirsQuery>;

export const ListDirsResponse = z.object({
  path: AbsolutePath,
  /** Null at the home directory: browsing never leaves it. */
  parent: AbsolutePath.nullable(),
  entries: z.array(DirEntry),
});
export type ListDirsResponse = z.infer<typeof ListDirsResponse>;

/** POST /api/fs/dirs → 201 (also when the folder already exists) */
export const CreateDirInput = z.object({ parent: InputPath, name: DirName });
export type CreateDirInput = z.infer<typeof CreateDirInput>;

export const CreateDirResponse = z.object({ path: AbsolutePath });
export type CreateDirResponse = z.infer<typeof CreateDirResponse>;

/**
 * Query of GET /api/workspaces/:workspaceId/files/{stat,list,content,raw}: a path inside the
 * workspace folder, `''` (the default) for the folder itself.
 */
export const FilePathQuery = z.object({ path: WorkspaceFilePath.default('') });
export type FilePathQuery = z.infer<typeof FilePathQuery>;

/** GET …/files/list: dirs first, then files, each by name. */
export const ListFilesResponse = z.object({ entries: z.array(FileEntry) });
export type ListFilesResponse = z.infer<typeof ListFilesResponse>;

/** GET …/files/all: workspace-relative paths of the workspace's files. */
export const AllFilesResponse = z.object({ paths: z.array(z.string()), truncated: z.boolean() });
export type AllFilesResponse = z.infer<typeof AllFilesResponse>;

export const FILE_SEARCH_QUERY_MAX = 500;

/**
 * GET …/files/search?q=&case=: lines of the workspace's files that hold `q` as typed (not a
 * pattern), ignoring case unless `case` is true. Files git ignores are skipped.
 */
export const SearchFilesQuery = z.object({
  q: z.string().min(1).max(FILE_SEARCH_QUERY_MAX),
  case: z.stringbool().default(false),
});
export type SearchFilesQuery = z.infer<typeof SearchFilesQuery>;

/** A line holding a match: `ranges` are `[start, end)` offsets into `text` (UTF-16 units). */
export const TextMatch = z.object({
  /** Relative to the workspace folder. */
  path: z.string(),
  /** 1-based. */
  line: z.number().int().min(1),
  /** The line, clipped around its first match (`clipMatchLine`). */
  text: z.string(),
  ranges: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])),
});
export type TextMatch = z.infer<typeof TextMatch>;

/** `truncated` when there were more matches than the response holds, or the search ran out of time. */
export const SearchFilesResponse = z.object({
  matches: z.array(TextMatch),
  truncated: z.boolean(),
});
export type SearchFilesResponse = z.infer<typeof SearchFilesResponse>;

/** GET /api/workspaces: every workspace; the client splits open and recent. */
export const ListWorkspacesResponse = z.object({ workspaces: z.array(Workspace) });
export type ListWorkspacesResponse = z.infer<typeof ListWorkspacesResponse>;

/**
 * POST /api/workspaces → 201 (created) or 200 (the real path was already a workspace; the
 * response carries that workspace, whose id may differ from the one sent).
 */
export const CreateWorkspaceInput = z.object({ id: WorkspaceId, path: InputPath });
export type CreateWorkspaceInput = z.infer<typeof CreateWorkspaceInput>;

/**
 * PATCH /api/workspaces/:id. `open: true` bumps lastOpenedAt; `open: false` clears tabIndex.
 * `tabIndex` moves an open tab to that position and renumbers the others.
 */
export const UpdateWorkspacePatch = z
  .strictObject({ open: z.boolean().optional(), tabIndex: z.number().int().min(0).optional() })
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateWorkspacePatch = z.infer<typeof UpdateWorkspacePatch>;

export const WorkspaceResponse = z.object({ workspace: Workspace });
export type WorkspaceResponse = z.infer<typeof WorkspaceResponse>;

/** GET /api/workspaces/:id/board */
export const BoardSnapshotResponse = z.object({
  board: Board,
  items: z.array(BoardItem),
  agents: z.array(Agent),
});
export type BoardSnapshotResponse = z.infer<typeof BoardSnapshotResponse>;

/** POST /api/boards/:boardId/items → 201 or 200; PATCH /api/items/:id → 200. DELETE → 204. */
export const BoardItemResponse = z.object({ item: BoardItem });
export type BoardItemResponse = z.infer<typeof BoardItemResponse>;

/** GET and PATCH /api/settings */
export const SettingsResponse = z.object({ settings: Settings });
export type SettingsResponse = z.infer<typeof SettingsResponse>;

/** GET /api/accounts */
export const ListAccountsResponse = z.object({ accounts: z.array(Account) });
export type ListAccountsResponse = z.infer<typeof ListAccountsResponse>;

/**
 * GET /api/quota: plan usage of each account on this machine. `refreshing`: the server has
 * started reading newer usage; asking again in a few seconds returns it.
 */
export const QuotaResponse = z.object({ quota: z.array(AccountQuota), refreshing: z.boolean() });
export type QuotaResponse = z.infer<typeof QuotaResponse>;

/** GET /api/models */
export const ListModelsResponse = z.object({ models: z.array(ModelOption) });
export type ListModelsResponse = z.infer<typeof ListModelsResponse>;

/** A slash command or skill that chats in a folder accept, without its slash. */
export const SlashCommand = z.object({
  name: z.string().min(1),
  description: z.string(),
  /** What may follow the name, e.g. `<file>`; empty for none. */
  argumentHint: z.string(),
  aliases: z.array(z.string()),
});
export type SlashCommand = z.infer<typeof SlashCommand>;

/** GET /api/workspaces/:workspaceId/commands[?account=]: empty when they cannot be listed. */
export const ListCommandsResponse = z.object({ commands: z.array(SlashCommand) });
export type ListCommandsResponse = z.infer<typeof ListCommandsResponse>;

/**
 * POST /api/workspaces/:id/agents → 201 or 200. Omitted model, effort and account come from
 * the settings (account: the default account, else the active one).
 */
export const CreateAgentInput = z.object({
  agentId: AgentId,
  itemId: ItemId,
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  title: AgentTitle.optional(),
  model: ModelId.optional(),
  effort: Effort.optional(),
  account: AccountName.optional(),
});
export type CreateAgentInput = z.infer<typeof CreateAgentInput>;

export const CreateAgentResponse = z.object({ agent: Agent, item: BoardItem });
export type CreateAgentResponse = z.infer<typeof CreateAgentResponse>;

/** PATCH /api/agents/:id */
export const UpdateAgentPatch = AgentConfigFields.partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateAgentPatch = z.infer<typeof UpdateAgentPatch>;

export const AgentResponse = z.object({ agent: Agent });
export type AgentResponse = z.infer<typeof AgentResponse>;

export const CHAT_QUERY_MAX = 500;

/**
 * GET /api/workspaces/:id/closed-chats?q=: the workspace's agents without a window, newest
 * activity first. `q` keeps those whose title has every word, plus those whose messages match
 * in the transcript index (when the box has one); only those carry a `snippet`.
 */
export const ListClosedChatsQuery = z.object({
  q: z.string().trim().max(CHAT_QUERY_MAX).optional(),
});
export type ListClosedChatsQuery = z.infer<typeof ListClosedChatsQuery>;

export const ClosedChat = z.object({
  agent: Agent,
  /** Message text around the match, plain text. */
  snippet: z.string().nullable(),
});
export type ClosedChat = z.infer<typeof ClosedChat>;

export const ListClosedChatsResponse = z.object({ chats: z.array(ClosedChat) });
export type ListClosedChatsResponse = z.infer<typeof ListClosedChatsResponse>;

/** What a browser needs to judge a chat's activity: its status and turns, not its transcript. */
export const ChatActivity = Agent.pick({
  id: true,
  workspaceId: true,
  title: true,
  status: true,
  turnStartedAt: true,
  lastActivityAt: true,
  handoff: true,
  createdAt: true,
}).extend({
  /** The chat has no window on its workspace's board. */
  closed: z.boolean(),
});
export type ChatActivity = z.infer<typeof ChatActivity>;

/**
 * GET /api/chats/activity: an SSE stream across every workspace. Each message is a whole
 * `ChatActivitySnapshot`, sent on connect and again a moment after a change: chats with a window
 * that are in a turn or have finished one, and closed chats waiting for a permission decision.
 * `workspaces` lists every workspace, new ones included. Whether a finished turn is unread is the browser's call, since what was seen is kept per device.
 */
export const ChatActivitySnapshot = z.object({
  chats: z.array(ChatActivity),
  /**
   * Every workspace, so a browser learns of tabs created behind its back (an agent's
   * `open_agents`, another device). Absent from servers of earlier releases.
   */
  workspaces: z.array(Workspace).default([]),
});
export type ChatActivitySnapshot = z.infer<typeof ChatActivitySnapshot>;

/**
 * POST /api/agents/:id/window → 201, or 200 when this window already exists. An agent has at
 * most one window: 409 when it has another one.
 */
export const OpenAgentWindowInput = z.object({
  itemId: ItemId,
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
});
export type OpenAgentWindowInput = z.infer<typeof OpenAgentWindowInput>;

/**
 * GET /api/transcript-retention: per Claude account (null: the default one), how many days
 * Claude keeps session files, and whether the setting is stored explicitly.
 */
export const TranscriptRetention = z.object({
  account: z.string().nullable(),
  days: z.number().int().positive(),
  persisted: z.boolean(),
});
export type TranscriptRetention = z.infer<typeof TranscriptRetention>;
export const TranscriptRetentionResponse = z.array(TranscriptRetention);
export type TranscriptRetentionResponse = z.infer<typeof TranscriptRetentionResponse>;

export const ENTRIES_PAGE_MAX = 500;

/** GET /api/agents/:id/entries?after=<seq>: entries with seq > after, oldest first. */
export const ListEntriesQuery = z.object({
  after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
});
export type ListEntriesQuery = z.infer<typeof ListEntriesQuery>;

export const ListEntriesResponse = z.object({ entries: z.array(AgentEntry) });
export type ListEntriesResponse = z.infer<typeof ListEntriesResponse>;

export const MESSAGE_TEXT_MAX = 100_000;
export const MESSAGE_ATTACHMENTS_MAX = 20;

/** A board item whose content goes with a message; read when the agent host receives it. */
export const MessageAttachment = z.object({ itemId: ItemId });
export type MessageAttachment = z.infer<typeof MessageAttachment>;

/** The fields of a message, for schemas that add their own. */
export const MessageFields = z.object({
  messageId: MessageId,
  text: z.string().max(MESSAGE_TEXT_MAX),
  attachments: z.array(MessageAttachment).max(MESSAGE_ATTACHMENTS_MAX).default([]),
});

/** A message has text, attachments, or both. */
export const messageHasContent = (input: {
  text: string;
  attachments: readonly MessageAttachment[];
}): boolean => input.text.length > 0 || input.attachments.length > 0;

const EMPTY_MESSAGE = { error: 'A message needs text or an attachment' };

/**
 * POST /api/agents/:id/messages → 202. `handoff`: the user asks for a handoff turn now; the api
 * sends the handoff instruction in place of the text and attachments, which may be empty.
 * While the agent waits on a pickup (`Agent.pendingPickup`), the message carries the old chat's
 * context; `continuePickup` lets it be empty. An empty one to an agent that no longer waits is a
 * repeat and sends nothing.
 */
export const SendMessageInput = MessageFields.extend({
  handoff: z.boolean().optional(),
  continuePickup: z.boolean().optional(),
}).refine(
  (input) => input.handoff === true || input.continuePickup === true || messageHasContent(input),
  EMPTY_MESSAGE,
);
export type SendMessageInput = z.infer<typeof SendMessageInput>;

/**
 * POST /api/agents/:id/pickup → 201, or 200 when this pickup was already made: opens a new
 * agent (same model, effort and account) in a window beside the old one, waiting on the pickup
 * until its first message. Idempotent on agentId.
 *
 * A message (`messageId`, `text`, `attachments`) comes only from clients of an earlier release,
 * saved before a reload: the pickup sends it at once with the old chat's context, as it did
 * when the user made it, and a repeat sends it again (the host stores each message id once).
 */
export const PickUpAgentInput = z.object({
  agentId: AgentId,
  itemId: ItemId,
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  messageId: MessageId.optional(),
  text: z.string().max(MESSAGE_TEXT_MAX).optional(),
  attachments: z.array(MessageAttachment).max(MESSAGE_ATTACHMENTS_MAX).optional(),
});
export type PickUpAgentInput = z.infer<typeof PickUpAgentInput>;

/** `item` is null when the new chat's window was closed before a repeat of the request. */
export const PickUpAgentResponse = z.object({ agent: Agent, item: BoardItem.nullable() });
export type PickUpAgentResponse = z.infer<typeof PickUpAgentResponse>;

/** POST /api/agents/:id/permissions/:requestId → 202 */
export const PermissionDecisionInput = z.object({
  decision: z.enum(['allow', 'deny']),
  message: z.string().max(10_000).optional(),
});
export type PermissionDecisionInput = z.infer<typeof PermissionDecisionInput>;

export const API_ERROR_CODES = [
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'too_many_attempts',
  'internal',
  'auth_not_configured',
  'host_unavailable',
  'machine_unavailable',
  'unavailable',
  /** A peer message refused: its sender sent too many, or its target has too many waiting. */
  'rate_limited',
  /** The hub does not let this machine's agents reach agents there. */
  'peer_not_allowed',
] as const;
export const ApiErrorCode = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;

export const API_ERROR_STATUS = {
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_many_attempts: 429,
  internal: 500,
  auth_not_configured: 503,
  host_unavailable: 503,
  machine_unavailable: 503,
  unavailable: 503,
  rate_limited: 429,
  peer_not_allowed: 403,
} as const satisfies Record<ApiErrorCode, number>;

/** Body of every non-2xx response. */
export const ApiErrorBody = z.object({
  error: z.object({
    code: ApiErrorCode,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
