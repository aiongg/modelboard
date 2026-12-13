import { chatActivityAt, titleMatches, type Project, type ProjectId } from '@modelboard/shared';
import type { ChatView, ProjectChatView, ProjectView } from '../components/types.ts';
import type { AgentActivity } from '../lib/core/agentStatus.ts';
import type { ChatAttention } from '../lib/core/attention.ts';
import { baseName } from '../lib/core/tabs.ts';
import { formatElapsed } from '../lib/core/usage.ts';
import { projectPath } from '../lib/routing/routes.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import { projectMachine } from './projectMachine.ts';

const projectView = (
  projects: ProjectsStore,
  machines: MachinesStore,
  activity: ReadonlyMap<ProjectId, AgentActivity>,
  project: Project,
  label: string,
  open: boolean,
): ProjectView => ({
  id: project.id,
  label,
  path: projects.pathOf(project),
  open,
  current: project.id === projects.activeId,
  href: projectPath(project.id),
  activity: activity.get(project.id) ?? 'idle',
  ...projectMachine(projects, machines, project),
});

/** The open projects, as the project tabs show them. */
export const tabViews = (
  projects: ProjectsStore,
  machines: MachinesStore,
  activity: ReadonlyMap<ProjectId, AgentActivity>,
): ProjectView[] =>
  projects.tabs.map((w) => projectView(projects, machines, activity, w, projects.label(w), true));

/** Open projects first, then the rest; each by recent use. */
export const projectViews = (
  projects: ProjectsStore,
  machines: MachinesStore,
  activity: ReadonlyMap<ProjectId, AgentActivity>,
): ProjectView[] =>
  projects.recent
    .filter((w) => w.open)
    .concat(projects.recent.filter((w) => !w.open))
    .map((w) => projectView(projects, machines, activity, w, baseName(w.path), w.open));

/** Snippets of the chats whose messages match a search, by agent id. */
export const chatSnippets = (
  chats: readonly { readonly agent: { readonly id: string }; readonly snippet: string | null }[],
): ReadonlyMap<string, string | null> => new Map(chats.map((c) => [c.agent.id, c.snippet]));

/**
 * The shown project's open chats, or while searching every chat that matches, newest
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
export const projectChatViews = (
  chats: readonly ChatAttention[],
  query: string,
  projects: ProjectsStore,
  now: number,
): ProjectChatView[] =>
  chats.flatMap((chat) => {
    if (!titleMatches(chat.title, query)) return [];
    const project = projects.all.get(chat.projectId);
    return [
      {
        id: chat.id,
        projectId: chat.projectId,
        title: chat.title,
        project: project ? baseName(project.path) : '',
        elapsed: formatElapsed(now - Date.parse(chat.activityAt)),
        activity: chat.activity,
        status: chat.status,
        turnStartedAt: chat.turnStartedAt,
        closed: chat.closed,
      },
    ];
  });
