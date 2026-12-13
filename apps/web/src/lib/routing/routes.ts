import {
  AgentId,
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
  'machines',
  'notifications',
  'device',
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
  | { readonly kind: 'project'; readonly projectId: ProjectId }
  /** Small screens' Chats tab; the project is the one whose board lies beneath. */
  | { readonly kind: 'chats'; readonly projectId: ProjectId | null }
  /** Small screens' Chat tab with no chat to show yet. */
  | { readonly kind: 'chat'; readonly projectId: ProjectId | null }
  /** Small screens' Files tab: the project's file tree and changes. */
  | { readonly kind: 'files'; readonly projectId: ProjectId | null }
  | { readonly kind: 'agent'; readonly projectId: ProjectId; readonly agentId: AgentId }
  | { readonly kind: 'note'; readonly projectId: ProjectId; readonly itemId: ItemId }
  | { readonly kind: 'github'; readonly projectId: ProjectId; readonly itemId: ItemId }
  | { readonly kind: 'file'; readonly projectId: ProjectId; readonly itemId: ItemId }
  | { readonly kind: 'diff'; readonly projectId: ProjectId; readonly itemId: ItemId }
  | {
      readonly kind: 'settings';
      readonly projectId: ProjectId | null;
      /** The section open; null for the list of sections. */
      readonly section: SettingsSection | null;
    }
  /** Search over earlier Claude conversations, lying over the page it was opened from. */
  | { readonly kind: 'history' }
  /** Token use and API-equivalent cost over time, lying over the page it was opened from. */
  | { readonly kind: 'usage' }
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
  { kind: 'settings' | 'history' | 'historyReader' | 'usage' }
>;

export const isOverlayRoute = (route: Route): route is OverlayRoute =>
  route.kind === 'settings' ||
  route.kind === 'history' ||
  route.kind === 'historyReader' ||
  route.kind === 'usage';

/** The machine segment of a history path that names this instance. */
const THIS_MACHINE = '-';

const historyRoute = (pathname: string, segments: readonly string[]): Route => {
  if (segments.length === 1) return { kind: 'history' };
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

const isTabName = (name: string | undefined): name is 'chats' | 'chat' | 'files' =>
  name === 'chats' || name === 'chat' || name === 'files';

/**
 * The path to show for `pathname`: project routes were under `/w/` before projects were called
 * projects, and links and bookmarks to them still open. Remove the alias after the next release.
 */
export const currentPath = (pathname: string): string =>
  pathname.startsWith('/w/') ? `/p/${pathname.slice('/w/'.length)}` : pathname;

/** `/t/:taskId`, `/c/:agentId`, `/closed`, `/history`, `/history/:machine/:conversationId/:seq?` (machine `-` is this instance), `/usage`, `/`, `/settings`, `/chats`, `/chat`, `/files`, `/p/:projectId`, `…/settings/:section`, `…/chats`, `…/chat` and `…/files` under either, and under a project `…/a/:agentId`, `…/n/:itemId`, `…/g/:itemId`, `…/f/:itemId`, `…/d/:itemId`; ids are UUIDs. */
export const parseRoute = (pathname: string): Route => {
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.length === 0) return { kind: 'home' };
  if (segments[0] === 'history') return historyRoute(pathname, segments);
  if (segments[0] === 'usage' && segments.length === 1) return { kind: 'usage' };
  if (segments[0] === 'closed' && segments.length === 1) return { kind: 'closed' };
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
  if (segments.length === 1 && isTabName(p)) return { kind: p, projectId: null };
  const projectId = ProjectId.safeParse(project);
  if (p !== 'p' || !projectId.success) return { kind: 'not_found', path: pathname };
  if (segments.length === 2) return { kind: 'project', projectId: projectId.data };
  if (type === 'settings' && segments.length <= 4) {
    return settingsRoute(pathname, projectId.data, id);
  }
  if (segments.length === 3 && isTabName(type)) {
    return { kind: type, projectId: projectId.data };
  }
  if (segments.length !== 4) return { kind: 'not_found', path: pathname };
  const agentId = AgentId.safeParse(id);
  if (type === 'a' && agentId.success) {
    return { kind: 'agent', projectId: projectId.data, agentId: agentId.data };
  }
  const itemId = ItemId.safeParse(id);
  if (type === 'n' && itemId.success) {
    return { kind: 'note', projectId: projectId.data, itemId: itemId.data };
  }
  if (type === 'g' && itemId.success) {
    return { kind: 'github', projectId: projectId.data, itemId: itemId.data };
  }
  if (type === 'f' && itemId.success) {
    return { kind: 'file', projectId: projectId.data, itemId: itemId.data };
  }
  if (type === 'd' && itemId.success) {
    return { kind: 'diff', projectId: projectId.data, itemId: itemId.data };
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
    case 'project':
      return `/p/${route.projectId}`;
    case 'agent':
      return `/p/${route.projectId}/a/${route.agentId}`;
    case 'note':
      return `/p/${route.projectId}/n/${route.itemId}`;
    case 'github':
      return `/p/${route.projectId}/g/${route.itemId}`;
    case 'file':
      return `/p/${route.projectId}/f/${route.itemId}`;
    case 'diff':
      return `/p/${route.projectId}/d/${route.itemId}`;
    case 'chats':
    case 'chat':
    case 'files':
      return `${route.projectId === null ? '' : `/p/${route.projectId}`}/${route.kind}`;
    case 'settings': {
      const base = route.projectId === null ? '' : `/p/${route.projectId}`;
      return `${base}/settings${route.section === null ? '' : `/${route.section}`}`;
    }
    case 'history':
      return '/history';
    case 'usage':
      return '/usage';
    case 'historyReader': {
      const machine = route.machine ?? THIS_MACHINE;
      const at = route.at === null ? '' : `/${String(route.at)}`;
      return `/history/${machine}/${encodeURIComponent(route.conversationId)}${at}`;
    }
    case 'not_found':
      return route.path;
  }
};

export const historyPath = (): string => routePath({ kind: 'history' });

export const boardPath = (): string => routePath({ kind: 'home' });

export const taskPath = (taskId: TaskId): string => routePath({ kind: 'task', taskId });

export const chatViewPath = (agentId: AgentId): string => routePath({ kind: 'chatView', agentId });

export const closedPath = (): string => routePath({ kind: 'closed' });

export const usagePath = (): string => routePath({ kind: 'usage' });

/** The reader for `conversationId` on `machine` (null: this instance), at chunk `at`. */
export const historyReaderPath = (
  machine: MachineId | null,
  conversationId: string,
  at: number | null = null,
): string => routePath({ kind: 'historyReader', machine, conversationId, at });

export const projectPath = (projectId: ProjectId): string =>
  routePath({ kind: 'project', projectId });

/** Settings, over the board of `projectId`; null when no project is open. */
export const settingsPath = (
  projectId: ProjectId | null,
  section: SettingsSection | null = null,
): string => routePath({ kind: 'settings', projectId, section });

/** The Chats tab, over the board of `projectId`; null when no project is open. */
export const chatsPath = (projectId: ProjectId | null): string =>
  routePath({ kind: 'chats', projectId });

/** The Chat tab with no chat open, over the board of `projectId`. */
export const noChatPath = (projectId: ProjectId | null): string =>
  routePath({ kind: 'chat', projectId });

/** The Files tab, over the board of `projectId`; null when no project is open. */
export const filesPath = (projectId: ProjectId | null): string =>
  routePath({ kind: 'files', projectId });

/** The project a route shows, if any. */
export const routeProjectId = (route: Route): ProjectId | null =>
  'projectId' in route ? route.projectId : null;

export const agentPath = (projectId: ProjectId, agentId: AgentId): string =>
  routePath({ kind: 'agent', projectId, agentId });

export const githubPath = (projectId: ProjectId, itemId: ItemId): string =>
  routePath({ kind: 'github', projectId, itemId });

export const notePath = (projectId: ProjectId, itemId: ItemId): string =>
  routePath({ kind: 'note', projectId, itemId });

export const filePath = (projectId: ProjectId, itemId: ItemId): string =>
  routePath({ kind: 'file', projectId, itemId });

export const diffPath = (projectId: ProjectId, itemId: ItemId): string =>
  routePath({ kind: 'diff', projectId, itemId });
