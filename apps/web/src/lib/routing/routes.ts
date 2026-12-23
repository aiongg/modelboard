import {
  AgentId,
  EntryId,
  HistoryConversationId,
  ItemId,
  MachineId,
  ProjectId,
  TaskId,
} from '@modelboard/shared';

export const SETTINGS_SECTIONS = [
  'agents',
  'accounts',
  'idle',
  'board',
  'projects',
  'mcp',
  'machines',
  'notifications',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type Route =
  /** Large screens: the board. Small screens: the Chats tab of the latest project. */
  | { readonly kind: 'home' }
  /** A task's view: its live chat and context rail. */
  | { readonly kind: 'task'; readonly taskId: TaskId }
  /** A chat (a session with no task). */
  | { readonly kind: 'chatView'; readonly agentId: AgentId }
  /** Closed tasks of every project. */
  | { readonly kind: 'closed' }
  /** A new chat: pick its project and task, write its first message. */
  | { readonly kind: 'newChat' }
  /** A route of the per-project canvas that no longer renders anything: the shell sends it to the board. */
  | { readonly kind: 'legacy' }
  | { readonly kind: 'agent'; readonly projectId: ProjectId; readonly agentId: AgentId }
  | {
      readonly kind: 'settings';
      readonly projectId: ProjectId | null;
      /** The section open; null for the list of sections. */
      readonly section: SettingsSection | null;
    }
  /** Token use and API-equivalent cost over time, lying over the page it was opened from. */
  | { readonly kind: 'usage' }
  /** The active agents on every computer and their context, lying over the page it was opened from. */
  | { readonly kind: 'agents' }
  /** The owner's folders of projects, edited; in the side nav's place on large screens. */
  | { readonly kind: 'editGroups' }
  /** One earlier conversation; `at` is the chunk to show first. */
  | {
      readonly kind: 'historyReader';
      /** null: this instance. */
      readonly machine: MachineId | null;
      readonly conversationId: string;
      readonly at: number | null;
    }
  | { readonly kind: 'not_found'; readonly path: string };

/** Routes that lie over the page they were opened from, which stays mounted beneath. */
export type OverlayRoute = Extract<
  Route,
  { kind: 'settings' | 'historyReader' | 'usage' | 'agents' | 'editGroups' }
>;

export const isOverlayRoute = (route: Route): route is OverlayRoute =>
  route.kind === 'settings' ||
  route.kind === 'historyReader' ||
  route.kind === 'usage' ||
  route.kind === 'agents' ||
  route.kind === 'editGroups';

/** The machine segment of a history path that names this instance. */
const THIS_MACHINE = '-';

const historyRoute = (pathname: string, segments: readonly string[]): Route => {
  if (segments.length === 1) return { kind: 'legacy' };
  const [, machineSegment, id, at] = segments;
  const machine = machineSegment === THIS_MACHINE ? null : MachineId.safeParse(machineSegment);
  const conversation = HistoryConversationId.safeParse(id);
  const seq = at === undefined ? null : /^\d{1,9}$/.test(at) ? Number(at) : -1;
  if (segments.length > 4 || machine?.success === false || !conversation.success || seq === -1) {
    return { kind: 'not_found', path: pathname };
  }
  return {
    kind: 'historyReader',
    machine: machine === null ? null : machine.data,
    conversationId: conversation.data,
    at: seq,
  };
};

const settingsRoute = (
  pathname: string,
  projectId: ProjectId | null,
  name: string | undefined,
): Route => {
  const section = SETTINGS_SECTIONS.find((s) => s === name) ?? null;
  return name !== undefined && section === null
    ? { kind: 'not_found', path: pathname }
    : { kind: 'settings', projectId, section };
};

const isTabName = (name: string | undefined): boolean =>
  name === 'chats' || name === 'chat' || name === 'files';

/** The kinds of board item that had a full-screen route under a project. */
const ITEM_SEGMENTS = new Set(['n', 'g', 'f', 'd']);

/**
 * The path to show for `pathname`: project routes were under `/w/` before projects were called
 * projects, and links and bookmarks to them still open. Remove the alias after the next release.
 */
export const currentPath = (pathname: string): string =>
  pathname.startsWith('/w/') ? `/p/${pathname.slice('/w/'.length)}` : pathname;

/** `/t/:taskId`, `/c/:agentId`, `/new`, `/closed`, `/history/:machine/:conversationId/:seq?` (machine `-` is this instance), `/usage`, `/agents`, `/groups`, `/`, `/settings/:section?`, `/p/:projectId/settings/:section?` and `/p/:projectId/a/:agentId`; ids are UUIDs. The old tabs and item routes (`/chats`, `/chat`, `/files`, `/p/:projectId`, its tabs and `…/n|g|f|d/:itemId`) parse as `legacy`. */
export const parseRoute = (pathname: string): Route => {
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.length === 0) return { kind: 'home' };
  if (segments[0] === 'history') return historyRoute(pathname, segments);
  if (segments[0] === 'usage' && segments.length === 1) return { kind: 'usage' };
  if (segments[0] === 'agents' && segments.length === 1) return { kind: 'agents' };
  if (segments[0] === 'groups' && segments.length === 1) return { kind: 'editGroups' };
  if (segments[0] === 'closed' && segments.length === 1) return { kind: 'closed' };
  if (segments[0] === 'new' && segments.length === 1) return { kind: 'newChat' };
  if (segments.length === 2 && segments[0] === 't') {
    const taskId = TaskId.safeParse(segments[1]);
    return taskId.success
      ? { kind: 'task', taskId: taskId.data }
      : { kind: 'not_found', path: pathname };
  }
  if (segments.length === 2 && segments[0] === 'c') {
    const agentId = AgentId.safeParse(segments[1]);
    return agentId.success
      ? { kind: 'chatView', agentId: agentId.data }
      : { kind: 'not_found', path: pathname };
  }
  if (segments[0] === 'settings' && segments.length <= 2) {
    return settingsRoute(pathname, null, segments[1]);
  }
  const [p, project, type, id] = segments;
  if (segments.length === 1 && isTabName(p)) return { kind: 'legacy' };
  const projectId = ProjectId.safeParse(project);
  if (p !== 'p' || !projectId.success) return { kind: 'not_found', path: pathname };
  if (segments.length === 2) return { kind: 'legacy' };
  if (type === 'settings' && segments.length <= 4) {
    return settingsRoute(pathname, projectId.data, id);
  }
  if (segments.length === 3 && isTabName(type)) return { kind: 'legacy' };
  if (segments.length !== 4) return { kind: 'not_found', path: pathname };
  const agentId = AgentId.safeParse(id);
  if (type === 'a' && agentId.success) {
    return { kind: 'agent', projectId: projectId.data, agentId: agentId.data };
  }
  if (type !== undefined && ITEM_SEGMENTS.has(type) && ItemId.safeParse(id).success) {
    return { kind: 'legacy' };
  }
  return { kind: 'not_found', path: pathname };
};

export const routePath = (route: Route): string => {
  switch (route.kind) {
    case 'home':
      return '/';
    case 'task':
      return `/t/${route.taskId}`;
    case 'chatView':
      return `/c/${route.agentId}`;
    case 'closed':
      return '/closed';
    case 'newChat':
      return '/new';
    case 'legacy':
      return '/';
    case 'agent':
      return `/p/${route.projectId}/a/${route.agentId}`;
    case 'settings': {
      const base = route.projectId === null ? '' : `/p/${route.projectId}`;
      return `${base}/settings${route.section === null ? '' : `/${route.section}`}`;
    }
    case 'usage':
      return '/usage';
    case 'agents':
      return '/agents';
    case 'editGroups':
      return '/groups';
    case 'historyReader': {
      const machine = route.machine ?? THIS_MACHINE;
      const at = route.at === null ? '' : `/${String(route.at)}`;
      return `/history/${machine}/${encodeURIComponent(route.conversationId)}${at}`;
    }
    case 'not_found':
      return route.path;
  }
};

export const boardPath = (): string => routePath({ kind: 'home' });

export const taskPath = (taskId: TaskId): string => routePath({ kind: 'task', taskId });

/** The task with one of its chats in the middle; `new`: the composer that starts a chat. */
export const taskChatPath = (taskId: TaskId, chat: AgentId | 'new'): string =>
  `${taskPath(taskId)}?chat=${chat}`;

export const chatViewPath = (agentId: AgentId): string => routePath({ kind: 'chatView', agentId });

/** A session's chat: in its task's view, or its own view when it has no task. */
export const sessionPath = (agentId: AgentId, taskId: TaskId | null): string =>
  taskId === null ? chatViewPath(agentId) : taskChatPath(taskId, agentId);

/**
 * A chat's or task's path with the message to scroll to and mark (`?entry=`): a chat view, or a
 * task with one of its chats in the middle.
 */
export const atEntry = (path: string, entryId: EntryId): string =>
  `${path}${path.includes('?') ? '&' : '?'}entry=${encodeURIComponent(entryId)}`;

/** The message a chat's address asks to scroll to (`?entry=`); null when none. */
export const entryOfSearch = (search: string): EntryId | null => {
  const entry = EntryId.safeParse(new URLSearchParams(search).get('entry'));
  return entry.success ? entry.data : null;
};

/** What the new chat screen shows chosen; the query keeps it across a reload. */
export interface NewChatChoice {
  /** Null: the default project (the home filter, else the last used). */
  readonly project: ProjectId | null;
  /** '' no task, 'new' a task made from the first message, else an open task of the project. */
  readonly task: TaskId | 'new' | '';
  /** The board slot the chat is pinned to once started. */
  readonly slot: number | null;
}

export const newChatPath = ({ project, task, slot }: Partial<NewChatChoice> = {}): string => {
  const params = new URLSearchParams();
  if (project) params.set('project', project);
  if (task) params.set('task', task);
  if (slot !== null && slot !== undefined) params.set('slot', String(slot));
  const query = params.toString();
  return query === '' ? '/new' : `/new?${query}`;
};

export const parseNewChatSearch = (search: string): NewChatChoice => {
  const params = new URLSearchParams(search);
  const project = ProjectId.safeParse(params.get('project'));
  const rawTask = params.get('task');
  const task = rawTask === 'new' ? 'new' : TaskId.safeParse(rawTask);
  const slot = Number(params.get('slot') ?? '');
  return {
    project: project.success ? project.data : null,
    task: task === 'new' ? 'new' : task.success ? task.data : '',
    slot: Number.isInteger(slot) && params.get('slot') !== null && slot >= 0 ? slot : null,
  };
};

export const closedPath = (): string => routePath({ kind: 'closed' });

export const usagePath = (): string => routePath({ kind: 'usage' });

export const agentsPath = (): string => routePath({ kind: 'agents' });

export const editGroupsPath = (): string => routePath({ kind: 'editGroups' });

/** The reader for `conversationId` on `machine` (null: this instance), at chunk `at`. */
export const historyReaderPath = (
  machine: MachineId | null,
  conversationId: string,
  at: number | null = null,
): string => routePath({ kind: 'historyReader', machine, conversationId, at });

/** Settings, over the board of `projectId`; null when no project is open. */
export const settingsPath = (
  projectId: ProjectId | null,
  section: SettingsSection | null = null,
): string => routePath({ kind: 'settings', projectId, section });
