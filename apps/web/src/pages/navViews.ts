import { chatActivityAt, titleMatches, type Workspace, type WorkspaceId } from '@modelboard/shared';
import type { ChatView, WorkspaceChatView, WorkspaceView } from '../components/types.ts';
import type { AgentActivity } from '../lib/core/agentStatus.ts';
import type { ChatAttention } from '../lib/core/attention.ts';
import { baseName } from '../lib/core/tabs.ts';
import { formatElapsed } from '../lib/core/usage.ts';
import { workspacePath } from '../lib/routing/routes.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';
import { workspaceMachine } from './workspaceMachine.ts';

const workspaceView = (
  workspaces: WorkspacesStore,
  machines: MachinesStore,
  activity: ReadonlyMap<WorkspaceId, AgentActivity>,
  workspace: Workspace,
  label: string,
  open: boolean,
): WorkspaceView => ({
  id: workspace.id,
  label,
  path: workspaces.pathOf(workspace),
  open,
  current: workspace.id === workspaces.activeId,
  href: workspacePath(workspace.id),
  activity: activity.get(workspace.id) ?? 'idle',
  ...workspaceMachine(workspaces, machines, workspace),
});

/** The open workspaces, as the workspace tabs show them. */
export const tabViews = (
  workspaces: WorkspacesStore,
  machines: MachinesStore,
  activity: ReadonlyMap<WorkspaceId, AgentActivity>,
): WorkspaceView[] =>
  workspaces.tabs.map((w) =>
    workspaceView(workspaces, machines, activity, w, workspaces.label(w), true),
  );

/** Open workspaces first, then the rest; each by recent use. */
export const workspaceViews = (
  workspaces: WorkspacesStore,
  machines: MachinesStore,
  activity: ReadonlyMap<WorkspaceId, AgentActivity>,
): WorkspaceView[] =>
  workspaces.recent
    .filter((w) => w.open)
    .concat(workspaces.recent.filter((w) => !w.open))
    .map((w) => workspaceView(workspaces, machines, activity, w, baseName(w.path), w.open));

/** Snippets of the chats whose messages match a search, by agent id. */
export const chatSnippets = (
  chats: readonly { readonly agent: { readonly id: string }; readonly snippet: string | null }[],
): ReadonlyMap<string, string | null> => new Map(chats.map((c) => [c.agent.id, c.snippet]));

/**
 * The shown workspace's open chats, or while searching every chat that matches, newest
 * activity first. `hits` holds the snippets of the chats whose messages match, by agent id.
 */
export const chatViews = (
  board: BoardStore | null,
  query: string,
  hits: ReadonlyMap<string, string | null> | null,
  agents: AgentsStore,
  now: number,
): ChatView[] => {
  if (!board) return [];
  const searching = query.trim() !== '';
  return board.chats.flatMap(({ agent, closed }) => {
    if (closed && !searching) return [];
    const hit = hits?.has(agent.id) === true;
    if (!hit && !titleMatches(agent.title, query)) return [];
    return [
      {
        id: agent.id,
        title: agent.title,
        elapsed: formatElapsed(now - Date.parse(chatActivityAt(agent))),
        snippet: hits?.get(agent.id) ?? null,
        activity: agents.activity(agent),
        status: agent.status,
        turnStartedAt: agent.turnStartedAt,
        closed,
      },
    ];
  });
};

/** The chats among `chats` whose titles match the query, as the navigation lists them. */
export const workspaceChatViews = (
  chats: readonly ChatAttention[],
  query: string,
  workspaces: WorkspacesStore,
  now: number,
): WorkspaceChatView[] =>
  chats.flatMap((chat) => {
    if (!titleMatches(chat.title, query)) return [];
    const workspace = workspaces.all.get(chat.workspaceId);
    return [
      {
        id: chat.id,
        workspaceId: chat.workspaceId,
        title: chat.title,
        workspace: workspace ? baseName(workspace.path) : '',
        elapsed: formatElapsed(now - Date.parse(chat.activityAt)),
        activity: chat.activity,
        status: chat.status,
        turnStartedAt: chat.turnStartedAt,
        closed: chat.closed,
      },
    ];
  });
