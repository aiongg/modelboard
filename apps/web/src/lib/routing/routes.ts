import { AgentId, ItemId, WorkspaceId } from '@modelboard/shared';

export type Route =
  | { readonly kind: 'home' }
  | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId }
  | { readonly kind: 'agent'; readonly workspaceId: WorkspaceId; readonly agentId: AgentId }
  | { readonly kind: 'note'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'github'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'file'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'diff'; readonly workspaceId: WorkspaceId; readonly itemId: ItemId }
  | { readonly kind: 'settings'; readonly workspaceId: WorkspaceId | null }
  | { readonly kind: 'not_found'; readonly path: string };

/** `/`, `/settings`, `/w/:workspaceId`, and under it `…/settings`, `…/a/:agentId`, `…/n/:itemId`, `…/g/:itemId`, `…/f/:itemId`, `…/d/:itemId`; ids are UUIDs. */
export const parseRoute = (pathname: string): Route => {
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.length === 0) return { kind: 'home' };
  if (segments.length === 1 && segments[0] === 'settings') {
    return { kind: 'settings', workspaceId: null };
  }
  const [w, workspace, type, id] = segments;
  const workspaceId = WorkspaceId.safeParse(workspace);
  if (w !== 'w' || !workspaceId.success) return { kind: 'not_found', path: pathname };
  if (segments.length === 2) return { kind: 'workspace', workspaceId: workspaceId.data };
  if (segments.length === 3 && type === 'settings') {
    return { kind: 'settings', workspaceId: workspaceId.data };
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
    case 'settings':
      return route.workspaceId === null ? '/settings' : `/w/${route.workspaceId}/settings`;
    case 'not_found':
      return route.path;
  }
};

export const workspacePath = (workspaceId: WorkspaceId): string =>
  routePath({ kind: 'workspace', workspaceId });

/** Settings, over the board of `workspaceId`; null when no workspace is open. */
export const settingsPath = (workspaceId: WorkspaceId | null): string =>
  routePath({ kind: 'settings', workspaceId });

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
