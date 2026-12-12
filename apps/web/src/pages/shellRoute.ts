import type { WorkspaceId } from '@modelboard/shared';
import { untrack } from 'svelte';
import { byRecent } from '../lib/core/tabs.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  agentPath,
  chatsPath,
  isOverlayRoute,
  parseRoute,
  routePath,
  routeWorkspaceId,
  workspacePath,
  type Route,
} from '../lib/routing/routes.ts';
import type { LastChat } from '../lib/routing/tabs.ts';
import type { DevicePrefsStore } from '../lib/state/devicePrefsStore.svelte.ts';
import type { LayoutStore } from '../lib/state/layoutStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';
import type { ItemRoute } from './itemRoutes.ts';

/**
 * What the shell knows when it maps a route to the shown workspace. Each field is read only
 * when the route needs it, so an effect tracks no more than that.
 */
export interface ShellRouteContext {
  readonly compact: boolean;
  readonly lastChat: LastChat | null;
  /** Every machine has listed its workspaces. */
  readonly settled: boolean;
  /** A workspace is shown and it is open. */
  shownOpen(): boolean;
  /** The most recently used open workspace. */
  latestTab(): WorkspaceId | undefined;
  /** A known workspace, open or not. */
  workspace(id: WorkspaceId): { readonly open: boolean } | undefined;
}

/** One step from a route towards the workspace to show. */
export type RouteStep =
  | { readonly kind: 'redirect'; readonly path: string; readonly forgetLastChat: boolean }
  | { readonly kind: 'show'; readonly workspaceId: WorkspaceId | null; readonly reopen: boolean }
  | { readonly kind: 'stay' };

const redirect = (path: string, forgetLastChat = false): RouteStep => ({
  kind: 'redirect',
  path,
  forgetLastChat,
});

/**
 * The route decides the shown workspace: a closed workspace in the URL reopens, an unknown one
 * goes home once every machine has listed its workspaces, and a route naming none (home,
 * settings) takes the most recent open workspace when any is open.
 */
export const routeStep = (route: Route, context: ShellRouteContext): RouteStep => {
  if (route.kind === 'not_found') return redirect('/');
  // The tabs are small screens'; large ones show the board, with the navigation beside it.
  if (
    (route.kind === 'chats' || route.kind === 'chat' || route.kind === 'files') &&
    !context.compact
  ) {
    const shown = route.workspaceId;
    return redirect(shown ? workspacePath(shown) : '/');
  }
  // History and usage name no workspace; the board beneath stays, or the most recent one shows.
  if (route.kind === 'history' || route.kind === 'historyReader' || route.kind === 'usage') {
    if (context.shownOpen()) return { kind: 'stay' };
    return { kind: 'show', workspaceId: context.latestTab() ?? null, reopen: false };
  }
  const last = context.lastChat;
  if (route.kind === 'chat' && last) return redirect(agentPath(last.workspaceId, last.agentId));
  const workspaceId = routeWorkspaceId(route);
  if (workspaceId === null) {
    const latest = context.latestTab();
    if (latest === undefined) return { kind: 'show', workspaceId: null, reopen: false };
    // Phones open on Chats: what needs the user comes first there.
    return redirect(
      route.kind === 'settings' ||
        route.kind === 'chats' ||
        route.kind === 'chat' ||
        route.kind === 'files'
        ? routePath({ ...route, workspaceId: latest })
        : context.compact && route.kind === 'home'
          ? chatsPath(latest)
          : workspacePath(latest),
    );
  }
  const workspace = context.workspace(workspaceId);
  if (!workspace) {
    // It may be on a machine that has not listed its workspaces yet.
    if (!context.settled) return { kind: 'stay' };
    return redirect('/', last?.workspaceId === workspaceId);
  }
  return { kind: 'show', workspaceId, reopen: !workspace.open };
};

/**
 * Shows the route, following redirects at once: Svelte does not reliably re-run an effect for
 * state the effect set itself, so a redirect left to the next run could leave no tab active.
 */
export const showRoute = (
  router: Router,
  workspaces: WorkspacesStore,
  layout: LayoutStore,
  devicePrefs: DevicePrefsStore,
): void => {
  const context: ShellRouteContext = {
    get compact() {
      return layout.compact;
    },
    get lastChat() {
      return devicePrefs.lastChat;
    },
    get settled() {
      return workspaces.settled;
    },
    shownOpen: () => {
      const shown =
        workspaces.activeId === null ? undefined : workspaces.all.get(workspaces.activeId);
      return shown?.open === true;
    },
    latestTab: () => byRecent(workspaces.tabs)[0]?.id,
    workspace: (id) => workspaces.all.get(id),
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
      const { workspaceId, reopen } = step;
      if (workspaceId !== null && reopen) {
        untrack(() => {
          workspaces.reopen(workspaceId);
        });
      }
      workspaces.activeId = workspaceId;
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
