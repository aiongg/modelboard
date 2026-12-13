import type { AgentId, ProjectId, TaskId } from '@modelboard/shared';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  chatViewPath,
  settingsPath,
  taskPath,
  isOverlayRoute,
  parseRoute,
  type Route,
} from '../lib/routing/routes.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';

/**
 * What the shell knows when it maps a route to the shown project. Each field is read only
 * when the route needs it, so an effect tracks no more than that.
 */
export interface ShellRouteContext {
  /** This instance's task feed has sent its snapshot, so an agent or task it lacks is unknown. */
  readonly tasksLoaded: boolean;
  /** The agent's task: null for a chat, undefined when the agent is not known. */
  agentTask(id: AgentId): TaskId | null | undefined;
  agentProject(id: AgentId): ProjectId | undefined;
  taskProject(id: TaskId): ProjectId | undefined;
}

/** One step from a route towards the project to show. */
export type RouteStep =
  | { readonly kind: 'redirect'; readonly path: string }
  | { readonly kind: 'show'; readonly projectId: ProjectId | null }
  | { readonly kind: 'stay' };

const redirect = (path: string): RouteStep => ({ kind: 'redirect', path });

/**
 * The board (`/`), task views, chats and Closed span every project; the shown project, whose
 * stream the task or chat on screen needs, is the one it belongs to. Routes of the per-project
 * canvas lead to their equivalents: an agent to its task, or to its chat; the rest to the board.
 */
export const routeStep = (route: Route, context: ShellRouteContext): RouteStep => {
  switch (route.kind) {
    case 'home':
    case 'closed':
      return { kind: 'show', projectId: null };
    case 'task':
      return { kind: 'show', projectId: context.taskProject(route.taskId) ?? null };
    case 'chatView': {
      const task = context.agentTask(route.agentId);
      if (task) return redirect(taskPath(task));
      return { kind: 'show', projectId: context.agentProject(route.agentId) ?? null };
    }
    case 'agent': {
      const task = context.agentTask(route.agentId);
      if (task === undefined && !context.tasksLoaded) return { kind: 'stay' };
      return redirect(task ? taskPath(task) : chatViewPath(route.agentId));
    }
    case 'settings':
      return route.projectId === null
        ? { kind: 'stay' }
        : redirect(settingsPath(null, route.section));
    case 'history':
    case 'historyReader':
    case 'usage':
      return { kind: 'stay' };
    case 'project':
    case 'chats':
    case 'chat':
    case 'files':
    case 'note':
    case 'github':
    case 'file':
    case 'diff':
    case 'not_found':
      return redirect('/');
  }
};

/**
 * Shows the route, following redirects at once: Svelte does not reliably re-run an effect for
 * state the effect set itself, so a redirect left to the next run could show nothing.
 */
export const showRoute = (
  router: Router,
  projects: ProjectsStore,
  tasks: TasksStore,
  agents: AgentsStore,
): void => {
  const context: ShellRouteContext = {
    get tasksLoaded() {
      return tasks.loaded(null);
    },
    agentTask: (id) => {
      const agent = tasks.agent(id) ?? agents.get(id);
      return agent?.taskId;
    },
    agentProject: (id) => (tasks.agent(id) ?? agents.get(id))?.projectId,
    taskProject: (id) => tasks.task(id)?.projectId,
  };
  for (;;) {
    const step = routeStep(router.route, context);
    if (step.kind === 'redirect') {
      router.navigate(step.path, { replace: true });
      continue;
    }
    if (step.kind === 'show') projects.activeId = step.projectId;
    return;
  }
};

/** Settings and history lie over the page they were opened from, which stays as it was. */
export const pageRouteOf = (router: Router): Route =>
  isOverlayRoute(router.route) && router.under !== null
    ? parseRoute(router.under.split('?', 1)[0] ?? '')
    : router.route;

