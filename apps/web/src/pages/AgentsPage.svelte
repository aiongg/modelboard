<script lang="ts">
  import type { ActiveAgent, AgentId } from '@modelboard/shared';
  import { onMount } from 'svelte';
  import AgentsScreen from '../components/organisms/AgentsScreen.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type {
    ActiveAgentGroupView,
    ActiveAgentView,
    ContextScaleLabel,
  } from '../components/types.ts';
  import {
    activeSince,
    activeStateText,
    contextGroups,
    contextMarks,
    handoffState,
    reminderMark,
    scaleWindow,
    type ContextGroupId,
  } from '../lib/core/activeAgents.ts';
  import { accountLabel } from '../lib/core/accounts.ts';
  import { modelName } from '../lib/core/modelLabel.ts';
  import { chatState } from '../lib/core/statusState.ts';
  import { formatTokens } from '../lib/core/usage.ts';
  import { chatViewPath, taskChatPath } from '../lib/routing/routes.ts';
  import {
    getActiveAgentsStore,
    getAgentsStore,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSettingsStore,
  } from '../lib/state/context.ts';
  import { machineName } from './historyViews.ts';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  const store = getActiveAgentsStore();
  const agentsStore = getAgentsStore();
  const projects = getProjectsStore();
  const machines = getMachinesStore();
  const settings = getSettingsStore();
  const router = getRouter();

  onMount(() => store.open());

  const agents = $derived(store.agents ?? []);
  const reminderSetting = $derived(settings.settings.remindBusyAboveTokens);
  const reminder = $derived(reminderMark(reminderSetting));
  const window = $derived(scaleWindow(agents));
  const marks = $derived(contextMarks(window, reminder));

  /** Labels closer than this to the limit's run into it. */
  const LABEL_ROOM = 0.16;
  const scale = $derived<ContextScaleLabel[]>([
    { text: '0', at: 0 },
    ...(marks.reminder !== null && marks.limit - marks.reminder >= LABEL_ROOM
      ? [{ text: formatTokens(reminder), at: marks.reminder }]
      : []),
    { text: formatTokens(marks.limitTokens), at: marks.limit },
    { text: formatTokens(window), at: 1 },
  ]);

  const nameOf = (agent: ActiveAgent): string => {
    const key = projects.taskKeyOf(agent.projectId);
    return agent.task && key !== undefined
      ? `${key}-${agent.task.path}`
      : (agent.task?.title ?? agent.title);
  };

  /** The request went out and the server refused it. */
  const refused = (agent: ActiveAgent): boolean => {
    const request = store.requests.get(agent.id);
    return (
      request?.sent === true &&
      agentsStore.outbox
        .get(agent.id)
        ?.some((m) => m.id === request.messageId && m.state === 'failed') === true
    );
  };

  const viewOf = (agent: ActiveAgent, group: ContextGroupId): ActiveAgentView => {
    const project = projects.displayOf(agent.projectId);
    const computer = projects.computerOf(agent.projectId);
    const offline = computer !== null && machines.get(computer)?.online !== true;
    const maxTokens = agent.context?.maxTokens ?? 0;
    const own = contextMarks(maxTokens > 0 ? maxTokens : window, reminder);
    const handoff = refused(agent) ? 'failed' : handoffState(agent, store.requests.has(agent.id));
    return {
      id: agent.id,
      projectKey: projects.taskKeyOf(agent.projectId) ?? project?.key ?? null,
      color: project?.color ?? 'blue',
      path: agent.task?.path ?? null,
      title: agent.task?.title ?? agent.title,
      state: chatState(agent),
      stateText: activeStateText(agent, offline),
      size: agent.context && formatTokens(agent.context.usedTokens),
      used: maxTokens > 0 ? Math.min(1, (agent.context?.usedTokens ?? 0) / maxTokens) : 0,
      reminderAt: own.reminder,
      limitAt: own.limit,
      window: maxTokens > 0 && maxTokens !== window ? `${formatTokens(maxTokens)} window` : null,
      machine: machines.list.length > 0 ? machineName(machines, computer) : null,
      offline,
      activeAt: activeSince(agent, offline),
      model: modelName(settings.of(computer).models, agent.model),
      account: accountLabel(settings.of(computer).accounts, agent.account),
      handoff: handoff !== 'none' ? handoff : group === 'under' || offline ? null : 'offer',
    };
  };

  const heading = (
    id: ContextGroupId,
    members: readonly ActiveAgent[],
  ): { name: string; rule: string } => {
    const mark = formatTokens(Math.min(reminder, marks.limitTokens));
    switch (id) {
      case 'over': {
        const smaller = members.some((a) => (a.context?.maxTokens ?? window) !== window);
        const over = `over ${formatTokens(marks.limitTokens)}`;
        return { name: 'Must hand off', rule: smaller ? `${over}, less in a small window` : over };
      }
      case 'warn':
        return reminderSetting === null
          ? { name: `Past ${mark}`, rule: '' }
          : { name: 'Past the reminder', rule: `over ${mark}` };
      case 'under':
        return { name: `Under ${mark}`, rule: '' };
    }
  };

  const groups = $derived(
    contextGroups(agents, reminder).map(({ id, agents: members }): ActiveAgentGroupView => ({
      id,
      ...heading(id, members),
      folded: store.folded.has(id),
      agents: members.map((agent) => viewOf(agent, id)),
    })),
  );

  const byId = (id: string): ActiveAgent | undefined => agents.find((a) => a.id === id);
  const undoable = $derived(store.undoable);
</script>

<ItemFullscreen>
  <AgentsScreen
    {groups}
    {scale}
    total={agents.length}
    loading={store.agents === null}
    details={store.details}
    onDetails={() => {
      store.details = !store.details;
    }}
    onFold={(id: ContextGroupId) => {
      if (!store.folded.delete(id)) store.folded.add(id);
    }}
    onOpen={(id: AgentId) => {
      const agent = byId(id);
      if (!agent) return;
      router.navigate(agent.task ? taskChatPath(agent.task.id, agent.id) : chatViewPath(agent.id));
    }}
    onHandOff={(id: AgentId) => {
      const agent = byId(id);
      if (!agent) return;
      const before = store.requests.get(id);
      if (before) agentsStore.discard(id, before.messageId);
      store.ask(agent, nameOf(agent));
    }}
    undo={undoable && { key: undoable.request.messageId, name: undoable.request.name }}
    onUndo={() => {
      if (undoable) store.undo(undoable.agentId);
    }}
    scrollTop={store.scrollTop}
    onScroll={(top: number) => {
      store.scrollTop = top;
    }}
    {onClose}
  />
</ItemFullscreen>
