import { AgentId, WorkspaceId } from '@modelboard/shared';

export type Route =
  | { readonly kind: 'home' }
  | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId }
  | { readonly kind: 'agent'; readonly workspaceId: WorkspaceId; readonly agentId: AgentId }
  | { readonly kind: 'not_found'; readonly path: string };

/** `/`, `/w/:workspaceId`, `/w/:workspaceId/a/:agentId`; ids must be UUIDs. */
export const parseRoute = (pathname: string): Route => {
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.length === 0) return { kind: 'home' };
  const [w, workspace, a, agent] = segments;
  const workspaceId = WorkspaceId.safeParse(workspace);
  if (w !== 'w' || !workspaceId.success) return { kind: 'not_found', path: pathname };
  if (segments.length === 2) return { kind: 'workspace', workspaceId: workspaceId.data };
  const agentId = AgentId.safeParse(agent);
  if (segments.length === 4 && a === 'a' && agentId.success) {
    return { kind: 'agent', workspaceId: workspaceId.data, agentId: agentId.data };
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
    case 'not_found':
      return route.path;
  }
};

export const workspacePath = (workspaceId: WorkspaceId): string =>
  routePath({ kind: 'workspace', workspaceId });

/** The workspace a route shows, if any. */
export const routeWorkspaceId = (route: Route): WorkspaceId | null =>
  route.kind === 'workspace' || route.kind === 'agent' ? route.workspaceId : null;

export const agentPath = (workspaceId: WorkspaceId, agentId: AgentId): string =>
  routePath({ kind: 'agent', workspaceId, agentId });
