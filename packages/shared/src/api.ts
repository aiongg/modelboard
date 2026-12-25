import { z } from 'zod';
import {
  AccountRef,
  Agent,
  AgentConfigFields,
  AgentTitle,
  Effort,
  ModelId,
  SessionRole,
} from './agent.ts';
import { AgentEntry } from './agent-entry.ts';
import { Board } from './board.ts';
import { BoardItem, NOTE_TEXT_MAX } from './board-item.ts';
import { HandoffData } from './card-kinds.ts';
import { BOARD_SLOTS_MAX, BoardSlot, BoardSlotRef, SlotIndex } from './board-slots.ts';
import { TaskCatchup, TaskCatchupHead } from './catchup.ts';
import { FolderOp, FolderTree } from './project-folders.ts';
import { DirEntry, DirName, FileEntry, ProjectFilePath } from './fs.ts';
import { withQuery } from './history.ts';
import { MachineMode, RunnerExportPreview } from './machine-mode.ts';
import type {
  HistoryChunksParams,
  HistoryConversationsParams,
  HistorySearchParams,
  HistorySimilarParams,
  HistoryUsageParams,
} from './history.ts';
import type { AskId, BoardId, PermissionRequestId } from './ids.ts';
import {
  AgentId,
  EntryId,
  ItemId,
  MachineId,
  MessageId,
  ProjectId,
  RewindId,
  TaskEventId,
  TaskId,
} from './ids.ts';
import { AccountQuota } from './quota.ts';
import { Timestamp } from './timestamps.ts';
import { Account, ModelOption, Settings } from './settings.ts';
import type { UploadId } from './uploads.ts';
import { AbsolutePath, PATH_MAX, Project, ProjectColor, ProjectKey } from './project.ts';
import {
  Ask,
  AskAnswer,
  CloseOutcome,
  Task,
  TASK_LABEL_MAX,
  TASK_LABELS_MAX,
  TASK_STATE_MAX,
  TASK_SUMMARY_MAX,
  TaskDependency,
  TaskEvent,
  TaskPriority,
  TaskRef,
  TaskTitle,
} from './task.ts';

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
  mcpServers: () => '/api/mcp-servers',
  mcpServer: (id: string) => `/api/mcp-servers/${id}`,
  mcpServerCheck: (id: string) => `/api/mcp-servers/${id}/check`,
  mcpOAuthConnect: (id: string) => `/api/mcp-servers/${id}/oauth/connect`,
  mcpOAuth: (id: string) => `/api/mcp-servers/${id}/oauth`,
  secrets: () => '/api/secrets',
  secret: (id: string) => `/api/secrets/${id}`,
  machines: () => '/api/machines',
  machine: (id: MachineId) => `/api/machines/${id}`,
  pairingCodes: () => '/api/pairing-codes',
  pairMachine: () => '/api/link/pair',
  installScript: () => '/api/link/install.sh',
  releaseSource: () => '/api/link/source.tar.gz',
  hubLink: () => '/api/hub',
  fsDirs: (path?: string) =>
    path === undefined ? '/api/fs/dirs' : `/api/fs/dirs?path=${encodeURIComponent(path)}`,
  githubItems: (projectId: ProjectId, repo: string, numbers: readonly number[]) =>
    `/api/projects/${projectId}/github/items?repo=${encodeURIComponent(repo)}&numbers=${numbers.join(',')}`,
  githubDetail: (projectId: ProjectId, repo: string, number: number) =>
    `/api/projects/${projectId}/github/detail?repo=${encodeURIComponent(repo)}&number=${String(number)}`,
  githubDiff: (projectId: ProjectId, repo: string, number: number, base: string | null) =>
    withQuery(`/api/projects/${projectId}/github/diff`, {
      repo,
      number,
      base: base ?? undefined,
    }),
  githubDiffFile: (
    projectId: ProjectId,
    repo: string,
    number: number,
    base: string | null,
    path: string,
  ) =>
    withQuery(`/api/projects/${projectId}/github/diff/file`, {
      repo,
      number,
      base: base ?? undefined,
      path,
    }),
  githubSummaries: (projectId: ProjectId, repo: string, numbers: readonly number[]) =>
    `/api/projects/${projectId}/github/summaries?repo=${encodeURIComponent(repo)}&numbers=${numbers.join(',')}`,
  githubSummary: (projectId: ProjectId) => `/api/projects/${projectId}/github/summary`,
  projects: () => '/api/projects',
  project: (id: ProjectId) => `/api/projects/${id}`,
  projectsDelete: () => '/api/projects/delete',
  projectBoard: (id: ProjectId) => `/api/projects/${id}/board`,
  projectFiles: (id: ProjectId, op: 'stat' | 'list' | 'content' | 'raw', path: string) =>
    `/api/projects/${id}/files/${op}?path=${encodeURIComponent(path)}`,
  projectFileDownload: (id: ProjectId, path: string) =>
    `/api/projects/${id}/files/raw?path=${encodeURIComponent(path)}&download=1`,
  projectUpload: (id: ProjectId, uploadId: UploadId, name: string) =>
    `/api/projects/${id}/uploads/${uploadId}?name=${encodeURIComponent(name)}`,
  projectDiff: (
    id: ProjectId,
    op: 'files' | 'file' | 'branches',
    query: { base?: string | null; head?: string | null; path?: string | null } = {},
  ) => {
    const params = new URLSearchParams();
    if (query.base) params.set('base', query.base);
    if (query.head) params.set('head', query.head);
    if (query.path != null) params.set('path', query.path);
    const text = params.toString();
    return `/api/projects/${id}/diff/${op}${text === '' ? '' : `?${text}`}`;
  },
  projectAllFiles: (id: ProjectId) => `/api/projects/${id}/files/all`,
  projectSearchFiles: (id: ProjectId, q: string, caseSensitive: boolean) =>
    `/api/projects/${id}/files/search?q=${encodeURIComponent(q)}&case=${String(caseSensitive)}`,
  projectCommands: (id: ProjectId, account: string | null) =>
    account === null
      ? `/api/projects/${id}/commands`
      : `/api/projects/${id}/commands?account=${encodeURIComponent(account)}`,
  projectAgents: (id: ProjectId) => `/api/projects/${id}/agents`,
  projectEvents: (id: ProjectId) => `/api/projects/${id}/events`,
  chatActivity: () => '/api/chats/activity',
  boardItems: (boardId: BoardId) => `/api/boards/${boardId}/items`,
  item: (id: ItemId) => `/api/items/${id}`,
  settings: () => '/api/settings',
  pushKey: () => '/api/push/key',
  pushSubscriptions: () => '/api/push/subscriptions',
  pushTest: () => '/api/push/test',
  accounts: () => '/api/accounts',
  quota: () => '/api/quota',
  models: () => '/api/models',
  claudeAccounts: () => '/api/claude-accounts',
  claudeAccount: (name: string) => `/api/claude-accounts/${encodeURIComponent(name)}`,
  claudeAccountLogin: (name: string) => `/api/claude-accounts/${encodeURIComponent(name)}/login`,
  claudeAccountLoginCode: (name: string) =>
    `/api/claude-accounts/${encodeURIComponent(name)}/login/code`,
  claudeAccountLogout: (name: string) => `/api/claude-accounts/${encodeURIComponent(name)}/logout`,
  activeAgents: () => '/api/agents/active',
  agent: (id: AgentId) => `/api/agents/${id}`,
  agentPickup: (id: AgentId) => `/api/agents/${id}/pickup`,
  agentFork: (id: AgentId) => `/api/agents/${id}/fork`,
  agentRewind: (id: AgentId) => `/api/agents/${id}/rewind`,
  /** POST: closes the chat and stops its agent (`AgentResponse`); a message reopens it. */
  agentClose: (id: AgentId) => `/api/agents/${id}/close`,
  /** POST: brings a closed chat back (`AgentResponse`); its agent stays stopped. Retry-safe. */
  agentReopen: (id: AgentId) => `/api/agents/${id}/reopen`,
  agentEntries: (id: AgentId, after?: number) =>
    after === undefined ? `/api/agents/${id}/entries` : `/api/agents/${id}/entries?after=${after}`,
  /** GET: the entries of the sub-agent run started by tool call `toolUseId`. */
  agentStepEntries: (id: AgentId, toolUseId: string) =>
    `/api/agents/${id}/steps/${encodeURIComponent(toolUseId)}`,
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
  projectTasks: (id: ProjectId, lifecycle?: TaskListFilter) =>
    withQuery(`/api/projects/${id}/tasks`, { lifecycle }),
  task: (id: TaskId) => `/api/tasks/${id}`,
  taskDependencies: (id: TaskId) => `/api/tasks/${id}/dependencies`,
  taskBrief: (id: TaskId) => `/api/tasks/${id}/brief`,
  taskClose: (id: TaskId) => `/api/tasks/${id}/close`,
  taskReopen: (id: TaskId) => `/api/tasks/${id}/reopen`,
  taskSeen: (id: TaskId) => `/api/tasks/${id}/seen`,
  taskSessions: (id: TaskId) => `/api/tasks/${id}/sessions`,
  taskAdopt: (id: TaskId) => `/api/tasks/${id}/adopt`,
  taskMerge: (id: TaskId) => `/api/tasks/${id}/merge`,
  /** No query: the POST that applies the switch. */
  taskAccountSwitch: (id: TaskId, query?: AccountSwitchQuery) =>
    withQuery(`/api/tasks/${id}/account-switch`, query ?? {}),
  taskHandoffs: (id: TaskId) => `/api/tasks/${id}/handoffs`,
  taskCatchupRefresh: (id: TaskId) => `/api/tasks/${id}/catchup/refresh`,
  askAnswer: (id: AskId) => `/api/asks/${id}/answer`,
  search: (query: SearchQuery) => withQuery('/api/search', query),
  boardSlots: () => '/api/board/slots',
  boardSlotsPlace: () => '/api/board/slots/place',
  boardSlotsRemove: () => '/api/board/slots/remove',
  boardSlotsRemoveMany: () => '/api/board/slots/remove-many',
  boardSlotsRestore: () => '/api/board/slots/restore',
  boardEvents: () => '/api/board/events',
  projectFolders: () => '/api/project-folders',
  projectFoldersOps: () => '/api/project-folders/ops',
  taskFeed: () => '/api/tasks/feed',
  closedTasks: () => '/api/tasks/closed',
} as const;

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

export const MachineName = z.string().trim().min(1).max(100);

/** Where the move of a machine's data to the hub stands (`POST /api/machines/<id>/move`). */
export const MACHINE_MOVE_PHASES = [
  'checking',
  'workers',
  'pausing',
  'restarting',
  'snapshot',
  'importing',
  'resuming',
  'failed',
] as const;
export const MachineMoveState = z.object({
  phase: z.enum(MACHINE_MOVE_PHASES),
  /** Set when phase is `failed`: what went wrong, and whether the machine is back in instance mode. */
  error: z.string().optional(),
});
export type MachineMoveState = z.infer<typeof MachineMoveState>;

/**
 * GET /api/machines/<id>/move/preview → what the move would do, shown before the owner confirms.
 * `refusal` is set when the move cannot start (offline, not an installed instance, already
 * moved, a pre-runner worker mid-turn); then `preview` may be absent.
 * POST /api/machines/<id>/move → 202 with the MachineSummary; progress shows in `move`.
 * POST /api/machines/<id>/move/cancel is not offered; a failed move rolls back by itself.
 */
export const MachineMovePreview = z.object({
  refusal: z.string().optional(),
  preview: RunnerExportPreview.optional(),
  /** Projects that would join an existing project's numbering: machine project id → hub project key. */
  joins: z
    .array(z.object({ projectId: z.string(), key: z.string().nullable(), joinsKey: z.string() }))
    .default([]),
});
export type MachineMovePreview = z.infer<typeof MachineMovePreview>;

/**
 * An update a machine started to a release it does not run yet, from its `update.json`. It
 * either still runs (an update builds within about ten minutes) or failed and left the machine
 * on its release; the machine tries again from `nextAttemptAt`, while its link is up.
 */
export const MachineUpdateAttempt = z.object({
  release: z.string(),
  attempts: z.number().int().min(1),
  lastAttemptAt: Timestamp,
  nextAttemptAt: Timestamp,
});
export type MachineUpdateAttempt = z.infer<typeof MachineUpdateAttempt>;

/**
 * How a machine's release compares with the hub's: `behind` and `ahead` by their commit times,
 * `different` when a time is missing on the side that would show which is later.
 */
export const ReleaseVsHub = z.enum(['same', 'behind', 'ahead', 'different']);
export type ReleaseVsHub = z.infer<typeof ReleaseVsHub>;

export const MachineSummary = z.object({
  id: MachineId,
  name: z.string(),
  /** Its link to this instance is up. */
  online: z.boolean(),
  /** The release it runs, as it said when its link came up; absent while offline. */
  release: z.string().optional(),
  /**
   * When the commit of its release was made, in seconds since the epoch; absent while offline
   * and for releases that do not say.
   */
  releaseTime: z.number().optional(),
  /** Its release against the hub's; absent while offline. */
  releaseVsHub: ReleaseVsHub.optional(),
  /** An update to a release it does not run yet, while online; absent when there is none. */
  update: MachineUpdateAttempt.optional(),
  /**
   * Its agents may list, read and message agents on this instance (see `peer.ts`). Off until
   * the user turns it on; agents here reach it either way.
   */
  allowAgents: z.boolean().default(false),
  /** How it runs: a full instance until it moves its data to this instance's database. */
  mode: MachineMode.default('instance'),
  /** The move in progress or the last one that failed; absent otherwise. */
  move: MachineMoveState.optional(),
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

export const ListMachinesResponse = z.object({
  machines: z.array(MachineSummary),
  /** The release this instance, the hub, runs: `dev` from a checkout. */
  hub: z
    .object({
      release: z.string(),
      releaseTime: z.number().optional(),
      /**
       * Agents that may work at once on this computer while its settings give no limit; absent
       * while its agent host cannot be asked.
       */
      defaultMaxRunningAgents: z.number().optional(),
    })
    .optional(),
});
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
/** `machine`: a paired machine's folders; none for this computer's. */
export const ListDirsQuery = z.object({
  path: InputPath.optional(),
  machine: MachineId.optional(),
});
export type ListDirsQuery = z.infer<typeof ListDirsQuery>;

export const ListDirsResponse = z.object({
  path: AbsolutePath,
  /** Null at the home directory: browsing never leaves it. */
  parent: AbsolutePath.nullable(),
  entries: z.array(DirEntry),
});
export type ListDirsResponse = z.infer<typeof ListDirsResponse>;

/** POST /api/fs/dirs → 201 (also when the folder already exists) */
export const CreateDirInput = z.object({
  parent: InputPath,
  name: DirName,
  machine: MachineId.optional(),
});
export type CreateDirInput = z.infer<typeof CreateDirInput>;

export const CreateDirResponse = z.object({ path: AbsolutePath });
export type CreateDirResponse = z.infer<typeof CreateDirResponse>;

/**
 * Query of GET /api/projects/:projectId/files/{stat,list,content,raw}: a path inside the
 * project folder, `''` (the default) for the folder itself.
 */
export const FilePathQuery = z.object({ path: ProjectFilePath.default('') });
export type FilePathQuery = z.infer<typeof FilePathQuery>;

/** GET …/files/raw: `download=1` sends any file as an attachment, not only images and PDFs. */
export const FileRawQuery = FilePathQuery.extend({ download: z.literal('1').optional() });
export type FileRawQuery = z.infer<typeof FileRawQuery>;

/** GET …/files/list: dirs first, then files, each by name. */
export const ListFilesResponse = z.object({ entries: z.array(FileEntry) });
export type ListFilesResponse = z.infer<typeof ListFilesResponse>;

/** GET …/files/all: project-relative paths of the project's files. */
export const AllFilesResponse = z.object({ paths: z.array(z.string()), truncated: z.boolean() });
export type AllFilesResponse = z.infer<typeof AllFilesResponse>;

export const FILE_SEARCH_QUERY_MAX = 500;

/**
 * GET …/files/search?q=&case=: lines of the project's files that hold `q` as typed (not a
 * pattern), ignoring case unless `case` is true. Files git ignores are skipped.
 */
export const SearchFilesQuery = z.object({
  q: z.string().min(1).max(FILE_SEARCH_QUERY_MAX),
  case: z.stringbool().default(false),
});
export type SearchFilesQuery = z.infer<typeof SearchFilesQuery>;

/** A line holding a match: `ranges` are `[start, end)` offsets into `text` (UTF-16 units). */
export const TextMatch = z.object({
  /** Relative to the project folder. */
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

/** GET /api/projects: every project; the client splits open and recent. */
export const ListProjectsResponse = z.object({ projects: z.array(Project) });
export type ListProjectsResponse = z.infer<typeof ListProjectsResponse>;

/**
 * POST /api/projects → 201 (created) or 200 (the real path was already a project; the
 * response carries that project, whose id may differ from the one sent).
 */
export const CreateProjectInput = z.object({ id: ProjectId, path: InputPath });
export type CreateProjectInput = z.infer<typeof CreateProjectInput>;

/**
 * PATCH /api/projects/:id. `open: true` bumps lastOpenedAt; `open: false` clears tabIndex.
 * `tabIndex` moves an open tab to that position and renumbers the others.
 */
export const UpdateProjectPatch = z
  .strictObject({
    open: z.boolean().optional(),
    tabIndex: z.number().int().min(0).optional(),
    /** Must be unique among projects; tasks' keys follow it. */
    key: ProjectKey.optional(),
    color: ProjectColor.optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateProjectPatch = z.infer<typeof UpdateProjectPatch>;

export const ProjectResponse = z.object({ project: Project });
export type ProjectResponse = z.infer<typeof ProjectResponse>;

/**
 * POST /api/projects/delete → 200 with the deleted projects. Deletes the folders of one project
 * together, hiding them with their history; 409 with the reason while any has open tasks or
 * running chats. Ids already deleted are skipped.
 */
export const DeleteProjectsInput = z.object({ ids: z.array(ProjectId).min(1).max(64) });
export type DeleteProjectsInput = z.infer<typeof DeleteProjectsInput>;
export const DeleteProjectsResponse = z.object({ projects: z.array(Project) });
export type DeleteProjectsResponse = z.infer<typeof DeleteProjectsResponse>;

/** GET /api/projects/:id/board */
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

/** GET /api/projects/:projectId/commands[?account=]: empty when they cannot be listed. */
export const ListCommandsResponse = z.object({ commands: z.array(SlashCommand) });
export type ListCommandsResponse = z.infer<typeof ListCommandsResponse>;

/**
 * POST /api/projects/:id/agents → 201 or 200. Omitted model, effort and account come from
 * the settings (account: the default account, else the active one).
 */
export const CreateAgentInput = z.object({
  agentId: AgentId,
  title: AgentTitle.optional(),
  model: ModelId.optional(),
  effort: Effort.optional(),
  account: AccountRef.optional(),
});
export type CreateAgentInput = z.infer<typeof CreateAgentInput>;

export const CreateAgentResponse = z.object({ agent: Agent });
export type CreateAgentResponse = z.infer<typeof CreateAgentResponse>;

/**
 * POST /api/agents/:id/close. `requestedAt` is when the owner closed the chat; a close older
 * than the chat's last change (a message reopened it meanwhile) does nothing. Older clients
 * send none.
 */
export const CloseAgentInput = z.object({ requestedAt: Timestamp.optional() });
export type CloseAgentInput = z.infer<typeof CloseAgentInput>;

/** PATCH /api/agents/:id */
export const UpdateAgentPatch = AgentConfigFields.partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateAgentPatch = z.infer<typeof UpdateAgentPatch>;

export const AgentResponse = z.object({ agent: Agent });
export type AgentResponse = z.infer<typeof AgentResponse>;

/** What a browser needs to judge a chat's activity: its status and turns, not its transcript. */
export const ChatActivity = Agent.pick({
  id: true,
  projectId: true,
  title: true,
  status: true,
  turnStartedAt: true,
  backgroundJobs: true,
  waitingPrompts: true,
  lastActivityAt: true,
  handoff: true,
  createdAt: true,
}).extend({});
export type ChatActivity = z.infer<typeof ChatActivity>;

/**
 * GET /api/chats/activity: an SSE stream across every project. Each message is a whole
 * `ChatActivitySnapshot`, sent on connect and again a moment after a change: of the newest
 * `TASK_FEED_CHATS_MAX` chats, those in a turn or that have finished one, and any agent waiting for
 * a permission decision. `projects` lists every project, new ones included. Whether a finished turn is unread is the browser's call, since what was seen is kept per device.
 */
export const ChatActivitySnapshot = z.object({
  chats: z.array(ChatActivity),
  /**
   * Every project, so a browser learns of tabs created behind its back (an agent's
   * `open_agents`, another device). Absent from servers of earlier releases.
   */
  projects: z.array(Project).default([]),
});
export type ChatActivitySnapshot = z.infer<typeof ChatActivitySnapshot>;

/** How long after its last turn an agent whose process ended still counts as active. */
export const ACTIVE_AGENT_MS = 60 * 60 * 1000;

/** An agent as the Agents screen lists it. */
export const ActiveAgent = Agent.pick({
  id: true,
  projectId: true,
  title: true,
  model: true,
  account: true,
  status: true,
  turnStartedAt: true,
  backgroundJobs: true,
  waitingPrompts: true,
  lastActivityAt: true,
  context: true,
  handoff: true,
  freshStart: true,
  createdAt: true,
}).extend({
  /** The open task it is a session of; null for a chat. */
  task: z.object({ id: TaskId, path: z.string(), title: z.string() }).nullable(),
});
export type ActiveAgent = z.infer<typeof ActiveAgent>;

/**
 * GET /api/agents/active: an SSE stream of the open chats, and sessions of open tasks, on every
 * computer whose process runs, that are at work, or that worked within `ACTIVE_AGENT_MS`. Each
 * message is the whole list, sent on connect and again a moment after a change.
 */
export const ActiveAgentsSnapshot = z.object({ agents: z.array(ActiveAgent) });
export type ActiveAgentsSnapshot = z.infer<typeof ActiveAgentsSnapshot>;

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
 * repeat and sends nothing. `model` and `effort`: the owner changed them for this message; its
 * turn runs on them, and a turn already running keeps its own.
 */
export const SendMessageInput = MessageFields.extend({
  handoff: z.boolean().optional(),
  continuePickup: z.boolean().optional(),
  model: ModelId.optional(),
  effort: Effort.optional(),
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
  messageId: MessageId.optional(),
  text: z.string().max(MESSAGE_TEXT_MAX).optional(),
  attachments: z.array(MessageAttachment).max(MESSAGE_ATTACHMENTS_MAX).optional(),
});
export type PickUpAgentInput = z.infer<typeof PickUpAgentInput>;

export const PickUpAgentResponse = z.object({ agent: Agent });
export type PickUpAgentResponse = z.infer<typeof PickUpAgentResponse>;

/**
 * POST /api/agents/:id/fork → 201 (200 on a repeat). Opens chat `agentId` as a fork of chat
 * `:id` made before the owner's message `entryId`: in the same project and task, with the same
 * model, effort and account, holding the conversation up to just before that message. Responds
 * once the fork's transcript is in place. Its first message carries a note on the fork.
 */
export const ForkAgentInput = z.object({
  agentId: AgentId,
  entryId: EntryId,
});
export type ForkAgentInput = z.infer<typeof ForkAgentInput>;

export const ForkAgentResponse = z.object({ agent: Agent });
export type ForkAgentResponse = z.infer<typeof ForkAgentResponse>;

/**
 * POST /api/agents/:id/rewind → 200 RewindAgentResponse. Drops the owner's message `entryId`
 * and everything after it from the chat's conversation; a running turn and background jobs
 * stop first. Files are not changed. A repeat of `rewindId` answers the agent as it is.
 */
export const RewindAgentInput = z.object({
  rewindId: RewindId,
  entryId: EntryId,
});
export type RewindAgentInput = z.infer<typeof RewindAgentInput>;

export const RewindAgentResponse = z.object({ agent: Agent });
export type RewindAgentResponse = z.infer<typeof RewindAgentResponse>;

/**
 * The owner's answers to an `AskUserQuestion` call, by question text: the chosen option's label,
 * several labels joined with ", ", or the text typed as "Other".
 */
export const QuestionAnswers = z.record(z.string().max(10_000), z.string().max(10_000));
export type QuestionAnswers = z.infer<typeof QuestionAnswers>;

/**
 * POST /api/agents/:id/permissions/:requestId → 202. `answers` goes with allowing an
 * `AskUserQuestion` call: the model reads them as the owner's answers.
 */
export const PermissionDecisionInput = z.object({
  decision: z.enum(['allow', 'deny']),
  message: z.string().max(10_000).optional(),
  answers: QuestionAnswers.optional(),
});
export type PermissionDecisionInput = z.infer<typeof PermissionDecisionInput>;

/** The options of an approval ask opened for a tool permission request. */
export const APPROVAL_OPTION_IDS = { allow: 'allow', deny: 'deny' } as const;

/**
 * The decision an answered ask gives the permission request it stands for (same id): an
 * approval allows only with its allow option, its text going with a denial; an answered question
 * lets the `AskUserQuestion` call go on, carrying the answer. Null for other kinds.
 */
export const permissionDecisionOf = (
  ask: Pick<Ask, 'kind' | 'answer'>,
): PermissionDecisionInput | null => {
  if (ask.answer === null) return null;
  if (ask.kind === 'question') return { decision: 'allow' };
  if (ask.kind !== 'approval') return null;
  if (ask.answer.optionId === APPROVAL_OPTION_IDS.allow) return { decision: 'allow' };
  const message = ask.answer.text.trim();
  return { decision: 'deny', ...(message !== '' && { message }) };
};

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
  /** A write for a machine whose data is moving to the hub; the client keeps it queued. */
  'machine_moving',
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
  machine_moving: 503,
} as const satisfies Record<ApiErrorCode, number>;

const TaskLabels = z.array(z.string().trim().min(1).max(TASK_LABEL_MAX)).max(TASK_LABELS_MAX);
/** Most dependencies one task may have. */
export const TASK_DEPENDENCIES_MAX = 50;
const DependsOn = z.array(TaskId).max(TASK_DEPENDENCIES_MAX);

/** Which tasks a listing holds: open ones (the default), closed ones, or all. */
export const TaskListFilter = z.enum(['open', 'closed', 'all']);
export type TaskListFilter = z.infer<typeof TaskListFilter>;

/** GET /api/projects/:id/tasks[?lifecycle=] */
export const ListTasksQuery = z.object({ lifecycle: TaskListFilter.default('open') });
export type ListTasksQuery = z.infer<typeof ListTasksQuery>;

/**
 * The project's tasks with what their status derives from (`deriveTaskStatus`): their
 * dependencies, unanswered asks and sessions.
 */
export const ListTasksResponse = z.object({
  tasks: z.array(Task),
  dependencies: z.array(TaskDependency),
  /** The tasks the listed ones depend on, from any project: a dependency is open while its target is. */
  dependsOn: z.array(TaskRef),
  /** Unanswered asks of the tasks listed. */
  asks: z.array(Ask),
  sessions: z.array(Agent),
});
export type ListTasksResponse = z.infer<typeof ListTasksResponse>;

/**
 * POST /api/projects/:id/tasks → 201, or 200 when the task exists already. `brief` becomes the
 * task's first note card (`briefItemId` its id). A task without `rank` goes after its siblings.
 */
export const CreateTaskInput = z.object({
  id: TaskId,
  title: TaskTitle,
  brief: z.string().max(NOTE_TEXT_MAX).optional(),
  briefItemId: ItemId.optional(),
  parentId: TaskId.nullable().optional(),
  rank: z.number().optional(),
  dependsOn: DependsOn.optional(),
  startWhenReady: z.boolean().optional(),
  /** What its first session starts with; left out: the starter's. */
  sessionModel: ModelId.optional(),
  sessionEffort: Effort.optional(),
  ownerReview: z.boolean().optional(),
  priority: TaskPriority.nullable().optional(),
  starred: z.boolean().optional(),
  labels: TaskLabels.optional(),
  aliases: TaskLabels.optional(),
});
export type CreateTaskInput = z.infer<typeof CreateTaskInput>;

/** The new task and its brief card (null when it has no brief or existed already). */
export const CreateTaskResponse = z.object({ task: Task, brief: BoardItem.nullable() });
export type CreateTaskResponse = z.infer<typeof CreateTaskResponse>;

/** PATCH /api/tasks/:id. Absolute values; `parentId` moves the task under another of its project. */
export const UpdateTaskPatch = z
  .strictObject({
    title: TaskTitle.optional(),
    state: z.string().max(TASK_STATE_MAX).optional(),
    parentId: TaskId.nullable().optional(),
    rank: z.number().optional(),
    startWhenReady: z.boolean().optional(),
    ownerReview: z.boolean().optional(),
    priority: TaskPriority.nullable().optional(),
    starred: z.boolean().optional(),
    labels: TaskLabels.optional(),
    aliases: TaskLabels.optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateTaskPatch = z.infer<typeof UpdateTaskPatch>;

/**
 * PUT /api/tasks/:id/brief (the owner): the brief's new text, until the task's first session
 * starts; the same `changeId` again changes nothing.
 */
export const ChangeBriefInput = z.object({
  changeId: TaskEventId,
  text: z.string().max(NOTE_TEXT_MAX),
});
export type ChangeBriefInput = z.infer<typeof ChangeBriefInput>;

export const TaskResponse = z.object({ task: Task });
export type TaskResponse = z.infer<typeof TaskResponse>;

/** PUT /api/tasks/:id/dependencies: all of them; one that would close a loop is a conflict. */
export const SetTaskDependenciesInput = z.object({ dependsOn: DependsOn });
export type SetTaskDependenciesInput = z.infer<typeof SetTaskDependenciesInput>;

export const TaskDependenciesResponse = z.object({ dependencies: z.array(TaskDependency) });
export type TaskDependenciesResponse = z.infer<typeof TaskDependenciesResponse>;

/** POST /api/tasks/:id/close (the owner). Closing again with the same outcome changes nothing. */
export const CloseTaskInput = z.object({
  outcome: CloseOutcome,
  summary: z.string().trim().max(TASK_SUMMARY_MAX).default(''),
  evidence: z.array(ItemId).max(50).default([]),
});
export type CloseTaskInput = z.infer<typeof CloseTaskInput>;

/** POST /api/tasks/:id/reopen (the owner); the comment goes to the journal. */
export const ReopenTaskInput = z.object({ comment: z.string().max(TASK_SUMMARY_MAX).default('') });
export type ReopenTaskInput = z.infer<typeof ReopenTaskInput>;

/**
 * POST /api/tasks/:id/merge (the owner): the task's sessions, cards, asks, journal, sub-tasks
 * and dependencies move to `into`, of the same project; the task closes as merged. Merging again
 * into the same task changes nothing.
 */
export const MergeTaskInput = z.object({ into: TaskId });
export type MergeTaskInput = z.infer<typeof MergeTaskInput>;

/** `task` is the one merged into, `merged` the one that closed. */
export const MergeTaskResponse = z.object({ task: Task, merged: Task });
export type MergeTaskResponse = z.infer<typeof MergeTaskResponse>;

/** GET /api/tasks/:id: the task and everything the task view shows. */
export const TaskDetailResponse = z.object({
  task: Task,
  /** Its cards, oldest first; the first note is the brief. */
  cards: z.array(BoardItem),
  /** All its asks, oldest first. */
  asks: z.array(Ask),
  /** Its sub-tasks, by rank. */
  children: z.array(Task),
  /** The tasks it waits for, from any project. */
  dependsOn: z.array(Task),
  /** Its sessions, oldest first. */
  sessions: z.array(Agent),
  /** Its journal, oldest first: the latest `TASK_JOURNAL_PAGE` lines. */
  journal: z.array(TaskEvent),
  /** How many handoffs its sessions wrote (`GET /api/tasks/:id/handoffs`). */
  handoffCount: z.number().int().min(0).default(0),
  /** Its catch-up; null when nothing has written one or refreshed it. */
  catchup: TaskCatchup.nullable().default(null),
  /** Heads of its sub-tasks' and dependencies' catch-ups, for those that have one. */
  catchupHeads: z.array(TaskCatchupHead).default([]),
});
export type TaskDetailResponse = z.infer<typeof TaskDetailResponse>;

export const TASK_JOURNAL_PAGE = 500;

/** What one session of a task left the next: a `session_ended` line of its journal. */
export const TaskHandoff = z.object({
  id: TaskEventId,
  taskId: TaskId,
  at: Timestamp,
  /** The session that handed off; null when the line names none. */
  agentId: AgentId.nullable(),
  data: HandoffData,
});
export type TaskHandoff = z.infer<typeof TaskHandoff>;

/** GET /api/tasks/:id/handoffs: every handoff of the task, newest first. */
export const TaskHandoffsResponse = z.object({ handoffs: z.array(TaskHandoff) });
export type TaskHandoffsResponse = z.infer<typeof TaskHandoffsResponse>;

/**
 * POST /api/tasks/:id/sessions: starts a chat on the task, its first message the task packet.
 * Idempotent on `sessionId`. A task has any number of open chats; `handoffFrom` continues one of
 * them, which closes it. Model, effort and account default to that chat's, else to the
 * settings.
 */
export const StartTaskSessionInput = z.object({
  sessionId: AgentId,
  /** Of the first message; a retry sends the same id, so the packet goes once. */
  messageId: MessageId,
  role: SessionRole.nullable().optional(),
  model: ModelId.optional(),
  effort: Effort.optional(),
  /** Null: the active account. */
  account: AccountRef.nullable().optional(),
  handoffFrom: AgentId.optional(),
  /** Added to the packet, e.g. why the owner started it now. */
  note: z.string().max(MESSAGE_TEXT_MAX).optional(),
  /** The owner's own first message, sent after the packet; a retry sends the same id. */
  message: z
    .object({ id: MessageId, text: z.string().trim().min(1).max(MESSAGE_TEXT_MAX) })
    .optional(),
});
export type StartTaskSessionInput = z.infer<typeof StartTaskSessionInput>;

/**
 * POST /api/tasks/:id/adopt (the owner): the chat becomes the first session of the task, which
 * has none yet. Adopting again changes nothing.
 */
export const AdoptChatInput = z.object({ agentId: AgentId });
export type AdoptChatInput = z.infer<typeof AdoptChatInput>;

/**
 * GET /api/tasks/:id/account-switch (preview) and POST (apply): the open chats of the task and
 * of its sub-tasks at any depth, by what the switch does to each (`accountSwitchMove`).
 */
export const AccountSwitchPlan = z.object({
  /** Small chats: they resume their conversation on the new account. */
  switch: z.array(AgentId),
  /** Large chats: their next turn starts fresh with a summary. Defaults for earlier servers. */
  fresh: z.array(AgentId).default([]),
  /** The main chat when it is large (at most one): it hands off first. */
  handOff: z.array(AgentId),
  already: z.array(AgentId),
  otherMachine: z.array(AgentId),
});
export type AccountSwitchPlan = z.infer<typeof AccountSwitchPlan>;

/** Query of GET /api/tasks/:id/account-switch; no `account`: the active account. */
export const AccountSwitchQuery = z.object({
  account: AccountRef.optional(),
  handoffAboveTokens: z.coerce.number().int().min(0),
});
export type AccountSwitchQuery = z.infer<typeof AccountSwitchQuery>;

/**
 * POST /api/tasks/:id/account-switch (the owner): moves the open chats of the task and its
 * sub-tasks to `account` (null: the active account), with no model call. Each chat at most
 * `handoffAboveTokens` of context resumes its conversation there from its next idle point; a
 * larger one starts a fresh conversation with a summary at its next turn, except the main chat,
 * which hands off first (`accountSwitchMove`). `id` is the client's, for its pending write; a
 * repeat finds the chats switched and changes nothing.
 */
export const SwitchTaskAccountInput = z.object({
  id: z.uuid(),
  account: AccountRef.nullable(),
  handoffAboveTokens: z.number().int().min(0),
});
export type SwitchTaskAccountInput = z.infer<typeof SwitchTaskAccountInput>;

export const AccountSwitchPlanResponse = z.object({ plan: AccountSwitchPlan });
export type AccountSwitchPlanResponse = z.infer<typeof AccountSwitchPlanResponse>;

export const AccountSwitchResponse = z.object({
  plan: AccountSwitchPlan,
  /** The chats the switch changed, as now stored. */
  agents: z.array(Agent),
});
export type AccountSwitchResponse = z.infer<typeof AccountSwitchResponse>;

export const StartTaskSessionResponse = z.object({ agent: Agent });
export type StartTaskSessionResponse = z.infer<typeof StartTaskSessionResponse>;

/** POST /api/asks/:id/answer (the owner). The same answer again changes nothing. */
export const AnswerAskInput = AskAnswer;
export type AnswerAskInput = z.infer<typeof AnswerAskInput>;

export const AskResponse = z.object({ ask: Ask });
export type AskResponse = z.infer<typeof AskResponse>;

/** GET /api/board/slots, and the result of placing or removing. */
export const BoardSlotsResponse = z.object({ slots: z.array(BoardSlot) });
export type BoardSlotsResponse = z.infer<typeof BoardSlotsResponse>;

/** POST /api/board/slots/place: see `placeOnBoard`. 409 when the board is full. */
export const PlaceOnBoardInput = z.object({ ref: BoardSlotRef, index: SlotIndex });
export type PlaceOnBoardInput = z.infer<typeof PlaceOnBoardInput>;

/** POST /api/board/slots/remove; succeeds when the item is not on the board. */
export const RemoveFromBoardInput = z.object({ ref: BoardSlotRef });
export type RemoveFromBoardInput = z.infer<typeof RemoveFromBoardInput>;

/** POST /api/board/slots/remove-many: unpins them all at once; ones not on the board are skipped. */
export const RemoveManyFromBoardInput = z.object({
  refs: z.array(BoardSlotRef).max(BOARD_SLOTS_MAX),
});
export type RemoveManyFromBoardInput = z.infer<typeof RemoveManyFromBoardInput>;

/**
 * POST /api/board/slots/restore: puts slots back as they were (see `restoreOnBoard`), for Undo
 * of remove-many. A closed or deleted task or chat is skipped.
 */
export const RestoreOnBoardInput = z.object({ slots: z.array(BoardSlot).max(BOARD_SLOTS_MAX) });
export type RestoreOnBoardInput = z.infer<typeof RestoreOnBoardInput>;

/** GET /api/project-folders, and the result of an op. */
export const FolderTreeResponse = z.object({ tree: FolderTree });
export type FolderTreeResponse = z.infer<typeof FolderTreeResponse>;

/** POST /api/project-folders/ops: one owner change; see `FolderOp`. Safe to repeat. */
export const FolderOpInput = z.object({ op: FolderOp });
export type FolderOpInput = z.infer<typeof FolderOpInput>;

/** The most tasks GET /api/tasks/closed returns. */
export const CLOSED_TASKS_MAX = 500;

/** GET /api/tasks/closed: closed tasks of every project, newest closure first. */
export const ClosedTasksResponse = z.object({ tasks: z.array(Task) });
export type ClosedTasksResponse = z.infer<typeof ClosedTasksResponse>;

/** An agent as the task feed carries it: what its status and listing need, no usage or transcript. */
export const FeedAgent = Agent.pick({
  id: true,
  projectId: true,
  taskId: true,
  role: true,
  title: true,
  status: true,
  turnStartedAt: true,
  backgroundJobs: true,
  waitingPrompts: true,
  lastActivityAt: true,
  closedAt: true,
  createdAt: true,
});
export type FeedAgent = z.infer<typeof FeedAgent>;

/** The start of a task's brief (its first note card), for tiles and to-do rows. */
export const TaskBriefExcerpt = z.object({
  taskId: TaskId,
  itemId: ItemId,
  text: z.string(),
  createdAt: Timestamp,
  /** When the brief last changed; null from machines on earlier releases. */
  updatedAt: Timestamp.nullable().default(null),
});
export type TaskBriefExcerpt = z.infer<typeof TaskBriefExcerpt>;

/** How much of a brief the feed sends. */
export const TASK_BRIEF_EXCERPT_MAX = 800;
/** The most chats a feed snapshot lists. */
export const TASK_FEED_CHATS_MAX = 100;

/** Every project's open tasks and recent chats, as the side nav and the board list them. */
export const TaskFeedSnapshot = z.object({
  tasks: z.array(Task),
  dependencies: z.array(TaskDependency),
  /** The tasks the listed ones depend on, from any project: a dependency is open while its target is. */
  dependsOn: z.array(TaskRef),
  /** Unanswered asks of the tasks listed. */
  asks: z.array(Ask),
  /** Sessions of the tasks listed. */
  sessions: z.array(FeedAgent),
  /** Agents without a task, newest activity first, at most `TASK_FEED_CHATS_MAX`. */
  chats: z.array(FeedAgent),
  briefs: z.array(TaskBriefExcerpt),
  /** Heads of the listed tasks' catch-ups, for those that have one. */
  catchupHeads: z.array(TaskCatchupHead).default([]),
});
export type TaskFeedSnapshot = z.infer<typeof TaskFeedSnapshot>;

/**
 * GET /api/tasks/feed: an SSE stream across every project. The first message is a snapshot;
 * then changes follow as they happen. `task.event` carries only dependency lines.
 */
export const TaskFeedMessage = z.discriminatedUnion('type', [
  TaskFeedSnapshot.extend({ type: z.literal('snapshot') }),
  z.object({ type: z.literal('task.upserted'), task: Task }),
  z.object({ type: z.literal('ask.upserted'), ask: Ask }),
  z.object({ type: z.literal('task.event'), event: TaskEvent }),
  z.object({ type: z.literal('agent.upserted'), agent: FeedAgent }),
  /** A note card of a task changed; the client keeps the earliest as the brief. */
  z.object({ type: z.literal('brief.upserted'), brief: TaskBriefExcerpt }),
]);
export type TaskFeedMessage = z.infer<typeof TaskFeedMessage>;

/** GET /api/search?q=&project= */
export const SEARCH_QUERY_MAX = 200;
export const SearchQuery = z.object({
  q: z.string().trim().min(1).max(SEARCH_QUERY_MAX),
  project: ProjectId.optional(),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

export const SEARCH_HIT_KINDS = ['task', 'card', 'chat'] as const;
export const SearchHitKind = z.enum(SEARCH_HIT_KINDS);
export type SearchHitKind = z.infer<typeof SearchHitKind>;

/**
 * One match, best first. A task's `id` is its `taskId`; a card's `taskId` is the task whose rail
 * shows it; a chat has none. `snippet` is plain text around the match.
 */
export const SearchHit = z.object({
  kind: SearchHitKind,
  id: z.string(),
  taskId: TaskId.optional(),
  projectId: ProjectId,
  title: z.string(),
  snippet: z.string(),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResponse = z.object({ hits: z.array(SearchHit) });
export type SearchResponse = z.infer<typeof SearchResponse>;

/** Body of every non-2xx response. */
export const ApiErrorBody = z.object({
  error: z.object({
    code: ApiErrorCode,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
