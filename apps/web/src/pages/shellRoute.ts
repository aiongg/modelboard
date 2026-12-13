import type { AgentId, ProjectId, TaskId } from '@modelboard/shared';
import { untrack } from 'svelte';
import { byRecent } from '../lib/core/tabs.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  agentPath,
  chatViewPath,
  chatsPath,
  settingsPath,
  taskPath,
  isOverlayRoute,
  parseRoute,
  routePath,
  routeProjectId,
  projectPath,
  type Route,
} from '../lib/routing/routes.ts';
import type { LastChat } from '../lib/routing/tabs.ts';
import type { DevicePrefsStore } from '../lib/state/devicePrefsStore.svelte.ts';
import type { LayoutStore } from '../lib/state/layoutStore.svelte.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import type { ItemRoute } from './itemRoutes.ts';

/**
 * What the shell knows when it maps a route to the shown project. Each field is read only
 * when the route needs it, so an effect tracks no more than that.
 */
export interface ShellRouteContext {
  readonly compact: boolean;
  readonly lastChat: LastChat | null;
  /** Every machine has listed its projects. */
  readonly settled: boolean;
  /** A project is shown and it is open. */
  shownOpen(): boolean;
  /** The most recently used open project. */
  latestTab(): ProjectId | undefined;
  /** A known project, open or not. */
  project(id: ProjectId): { readonly open: boolean } | undefined;
  /** This instance's task feed has sent its snapshot, so an agent or task it lacks is unknown. */
  readonly tasksLoaded: boolean;
  /** The agent's task: null for a chat, undefined when the agent is not known. */
  agentTask(id: AgentId): TaskId | null | undefined;
  agentProject(id: AgentId): ProjectId | undefined;
  taskProject(id: TaskId): ProjectId | undefined;
  /** The task's newest session. */
  taskSession(id: TaskId): { readonly projectId: ProjectId; readonly agentId: AgentId } | undefined;
}

/** One step from a route towards the project to show. */
export type RouteStep =
  | { readonly kind: 'redirect'; readonly path: string; readonly forgetLastChat: boolean }
  | { readonly kind: 'show'; readonly projectId: ProjectId | null; readonly reopen: boolean }
  | { readonly kind: 'stay' };

const redirect = (path: string, forgetLastChat = false): RouteStep => ({
  kind: 'redirect',
  path,
  forgetLastChat,
});

/**
 * Large screens: the board (`/`), task views, chats and Closed span every project; the shown
 * project, whose stream the task or chat on screen needs, is the one it belongs to. Routes of
 * the per-project canvas lead to their equivalents: an agent to its task, or to its chat.
 */
const largeRouteStep = (route: Route, context: ShellRouteContext): RouteStep => {
  switch (route.kind) {
    case 'home':
    case 'closed':
      return { kind: 'show', projectId: null, reopen: false };
    case 'task':
      return { kind: 'show', projectId: context.taskProject(route.taskId) ?? null, reopen: false };
    case 'chatView': {
      const task = context.agentTask(route.agentId);
      if (task) return redirect(taskPath(task));
      return {
        kind: 'show',
        projectId: context.agentProject(route.agentId) ?? null,
        reopen: false,
      };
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

/** Small screens keep the per-project layout: task and chat routes lead to the chat's page. */
const compactTaskRoute = (route: Route, context: ShellRouteContext): RouteStep | null => {
  if (route.kind === 'closed') return redirect('/');
  if (route.kind === 'task') {
    const session = context.taskSession(route.taskId);
    if (session) return redirect(agentPath(session.projectId, session.agentId));
    return context.tasksLoaded ? redirect('/') : { kind: 'stay' };
  }
  if (route.kind === 'chatView') {
    const projectId = context.agentProject(route.agentId);
    if (projectId) return redirect(agentPath(projectId, route.agentId));
    return context.tasksLoaded ? redirect('/') : { kind: 'stay' };
  }
  return null;
};

/**
 * The route decides the shown project. Large screens: see `largeRouteStep`. Small screens: a
 * closed project in the URL reopens, an unknown one
 * goes home once every machine has listed its projects, and a route naming none (home,
 * settings) takes the most recent open project when any is open.
 */
export const routeStep = (route: Route, context: ShellRouteContext): RouteStep => {
  if (!context.compact) return largeRouteStep(route, context);
  const taskStep = compactTaskRoute(route, context);
  if (taskStep) return taskStep;
  if (route.kind === 'not_found') return redirect('/');
  // History and usage name no project; the board beneath stays, or the most recent one shows.
  if (route.kind === 'history' || route.kind === 'historyReader' || route.kind === 'usage') {
    if (context.shownOpen()) return { kind: 'stay' };
    return { kind: 'show', projectId: context.latestTab() ?? null, reopen: false };
  }
  const last = context.lastChat;
  if (route.kind === 'chat' && last) return redirect(agentPath(last.projectId, last.agentId));
  const projectId = routeProjectId(route);
  if (projectId === null) {
    const latest = context.latestTab();
    if (latest === undefined) return { kind: 'show', projectId: null, reopen: false };
    // Phones open on Chats: what needs the user comes first there.
    return redirect(
      route.kind === 'settings' ||
        route.kind === 'chats' ||
        route.kind === 'chat' ||
        route.kind === 'files'
        ? routePath({ ...route, projectId: latest })
        : route.kind === 'home'
          ? chatsPath(latest)
          : projectPath(latest),
    );
  }
  const project = context.project(projectId);
  if (!project) {
    // It may be on a machine that has not listed its projects yet.
    if (!context.settled) return { kind: 'stay' };
    return redirect('/', last?.projectId === projectId);
  }
  return { kind: 'show', projectId, reopen: !project.open };
};

/**
 * Shows the route, following redirects at once: Svelte does not reliably re-run an effect for
 * state the effect set itself, so a redirect left to the next run could leave no tab active.
 */
export const showRoute = (
  router: Router,
  projects: ProjectsStore,
  layout: LayoutStore,
  devicePrefs: DevicePrefsStore,
  tasks: TasksStore,
  agents: AgentsStore,
): void => {
  const context: ShellRouteContext = {
    get compact() {
      return layout.compact;
    },
    get lastChat() {
      return devicePrefs.lastChat;
    },
    get settled() {
      return projects.settled;
    },
    shownOpen: () => {
      const shown = projects.activeId === null ? undefined : projects.all.get(projects.activeId);
      return shown?.open === true;
    },
    latestTab: () => byRecent(projects.tabs)[0]?.id,
    project: (id) => projects.all.get(id),
    get tasksLoaded() {
      return tasks.loaded(null);
    },
    agentTask: (id) => {
      const agent = tasks.agent(id) ?? agents.get(id);
      return agent?.taskId;
    },
    agentProject: (id) => (tasks.agent(id) ?? agents.get(id))?.projectId,
    taskProject: (id) => tasks.task(id)?.projectId,
    taskSession: (id) => {
      const session = tasks.liveSession(id);
      return session && { projectId: session.projectId, agentId: session.id };
    },
  };
  for (;;) {
    const step = routeStep(router.route, context);
    if (step.kind === 'redirect') {
      if (step.forgetLastChat) {
        untrack(() => {
          devicePrefs.setLastChat(null);
        });
      }
      router.navigate(step.path, { replace: true });
      continue;
    }
    if (step.kind === 'show') {
      const { projectId, reopen } = step;
      if (projectId !== null && reopen) {
        untrack(() => {
          projects.reopen(projectId);
        });
      }
      projects.activeId = projectId;
    }
    return;
  }
};

/** Settings and history lie over the page they were opened from, which stays as it was. */
export const pageRouteOf = (router: Router): Route =>
  isOverlayRoute(router.route) && router.under !== null ? parseRoute(router.under) : router.route;

/** The board item a route names, if any. */
export const itemRouteOf = (route: Route): ItemRoute | null =>
  route.kind === 'agent' ||
  route.kind === 'note' ||
  route.kind === 'github' ||
  route.kind === 'file' ||
  route.kind === 'diff'
    ? route
    : null;
