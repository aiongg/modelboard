import { AgentId, HistoryConversationId, ItemId, MachineId, WorkspaceId } from '@modelboard/shared';

export const SETTINGS_SECTIONS = [
  'agents',
  'accounts',
  'idle',
  'board',
  'machines',
  'device',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type Route =
  | { readonly kind: 'home' }
  | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId }
  /** Small screens' Chats tab; the workspace is the one whose board lies beneath. */
  | { readonly kind: 'chats'; readonly workspaceId: WorkspaceId | null }
  /** Small screens' Chat tab with no chat to show yet. */
  | { readonly kind: 'chat'; readonly workspaceId: WorkspaceId | null }
  /** Small screens' Files tab: the workspace's file tree and changes. */
  | { readonly kind: 'files'; readonly workspaceId: WorkspaceId | null }
  | { readonly kind: 'agent'; readonly workspaceId: WorkspaceId; readonly agentId: AgentId }
  | { readonly kind: 'note'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'github'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'file'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'diff'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | {
      readonly kind: 'settings';
      readonly workspaceId: WorkspaceId | null;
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
  workspaceId: WorkspaceId | null,
  name: string | undefined,
): Route => {
  const section = SETTINGS_SECTIONS.find((s) => s === name) ?? null;
  return name !== undefined && section === null
    ? { kind: 'not_found', path: pathname }
    : { kind: 'settings', workspaceId, section };
};

const isTabName = (name: string | undefined): name is 'chats' | 'chat' | 'files' =>
  name === 'chats' || name === 'chat' || name === 'files';

/** `/history`, `/history/:machine/:conversationId/:seq?` (machine `-` is this instance), `/usage`, `/`, `/settings`, `/chats`, `/chat`, `/files`, `/w/:workspaceId`, `…/settings/:section`, `…/chats`, `…/chat` and `…/files` under either, and under a workspace `…/a/:agentId`, `…/n/:itemId`, `…/g/:itemId`, `…/f/:itemId`, `…/d/:itemId`; ids are UUIDs. */
export const parseRoute = (pathname: string): Route => {
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.length === 0) return { kind: 'home' };
  if (segments[0] === 'history') return historyRoute(pathname, segments);
  if (segments[0] === 'usage' && segments.length === 1) return { kind: 'usage' };
  if (segments[0] === 'settings' && segments.length <= 2) {
    return settingsRoute(pathname, null, segments[1]);
  }
  const [w, workspace, type, id] = segments;
  if (segments.length === 1 && isTabName(w)) return { kind: w, workspaceId: null };
  const workspaceId = WorkspaceId.safeParse(workspace);
  if (w !== 'w' || !workspaceId.success) return { kind: 'not_found', path: pathname };
  if (segments.length === 2) return { kind: 'workspace', workspaceId: workspaceId.data };
  if (type === 'settings' && segments.length <= 4) {
    return settingsRoute(pathname, workspaceId.data, id);
  }
  if (segments.length === 3 && isTabName(type)) {
    return { kind: type, workspaceId: workspaceId.data };
  }
  if (segments.length !== 4) return { kind: 'not_found', path: pathname };
  const agentId = AgentId.safeParse(id);
  if (type === 'a' && agentId.success) {
    return { kind: 'agent', workspaceId: workspaceId.data, agentId: agentId.data };
  }
  const itemId = ItemId.safeParse(id);
  if (type === 'n' && itemId.success) {
    return { kind: 'note', workspaceId: workspaceId.data, itemId: itemId.data };
  }
  if (type === 'g' && itemId.success) {
    return { kind: 'github', workspaceId: workspaceId.data, itemId: itemId.data };
  }
  if (type === 'f' && itemId.success) {
    return { kind: 'file', workspaceId: workspaceId.data, itemId: itemId.data };
  }
  if (type === 'd' && itemId.success) {
    return { kind: 'diff', workspaceId: workspaceId.data, itemId: itemId.data };
  }
  return { kind: 'not_found', path: pathname };
};

export const routePath = (route: Route): string => {
  switch (route.kind) {
    case 'home':
      return '/';
    case 'workspace':
      return `/w/${route.workspaceId}`;
    case 'agent':
      return `/w/${route.workspaceId}/a/${route.agentId}`;
    case 'note':
      return `/w/${route.workspaceId}/n/${route.itemId}`;
    case 'github':
      return `/w/${route.workspaceId}/g/${route.itemId}`;
    case 'file':
      return `/w/${route.workspaceId}/f/${route.itemId}`;
    case 'diff':
      return `/w/${route.workspaceId}/d/${route.itemId}`;
    case 'chats':
    case 'chat':
    case 'files':
      return `${route.workspaceId === null ? '' : `/w/${route.workspaceId}`}/${route.kind}`;
    case 'settings': {
      const base = route.workspaceId === null ? '' : `/w/${route.workspaceId}`;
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

export const usagePath = (): string => routePath({ kind: 'usage' });

/** The reader for `conversationId` on `machine` (null: this instance), at chunk `at`. */
export const historyReaderPath = (
  machine: MachineId | null,
  conversationId: string,
  at: number | null = null,
): string => routePath({ kind: 'historyReader', machine, conversationId, at });

export const workspacePath = (workspaceId: WorkspaceId): string =>
  routePath({ kind: 'workspace', workspaceId });

/** Settings, over the board of `workspaceId`; null when no workspace is open. */
export const settingsPath = (
  workspaceId: WorkspaceId | null,
  section: SettingsSection | null = null,
): string => routePath({ kind: 'settings', workspaceId, section });

/** The Chats tab, over the board of `workspaceId`; null when no workspace is open. */
export const chatsPath = (workspaceId: WorkspaceId | null): string =>
  routePath({ kind: 'chats', workspaceId });

/** The Chat tab with no chat open, over the board of `workspaceId`. */
export const noChatPath = (workspaceId: WorkspaceId | null): string =>
  routePath({ kind: 'chat', workspaceId });

/** The Files tab, over the board of `workspaceId`; null when no workspace is open. */
export const filesPath = (workspaceId: WorkspaceId | null): string =>
  routePath({ kind: 'files', workspaceId });

/** The workspace a route shows, if any. */
export const routeWorkspaceId = (route: Route): WorkspaceId | null =>
  'workspaceId' in route ? route.workspaceId : null;

export const agentPath = (workspaceId: WorkspaceId, agentId: AgentId): string =>
  routePath({ kind: 'agent', workspaceId, agentId });

export const githubPath = (workspaceId: WorkspaceId, itemId: ItemId): string =>
  routePath({ kind: 'github', workspaceId, itemId });

export const notePath = (workspaceId: WorkspaceId, itemId: ItemId): string =>
  routePath({ kind: 'note', workspaceId, itemId });

export const filePath = (workspaceId: WorkspaceId, itemId: ItemId): string =>
  routePath({ kind: 'file', workspaceId, itemId });

export const diffPath = (workspaceId: WorkspaceId, itemId: ItemId): string =>
  routePath({ kind: 'diff', workspaceId, itemId });
