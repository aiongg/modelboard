<script lang="ts">
  import type { AgentId, ItemId, ProjectId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import AgentChat from '../components/organisms/AgentChat.svelte';
  import type { TranscriptTaskView } from '../components/types.ts';
  import { chatViewPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getCommandsStore,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSettingsStore,
    getUploadsStore,
    getViewportStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData, quotaSources } from './agentChat.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import { itemPath } from './itemRoutes.ts';

  /**
   * One session's chat in the main column of a task or chat view, over today's stores, under
   * the page's own header.
   */
  interface Props {
    projectId: ProjectId;
    agentId: AgentId;
    /** A task session: asks inline, protocol lines, the context rail. */
    task?: TranscriptTaskView | undefined;
    /** Small screens: the composer and menus as on a phone. */
    compact?: boolean;
  }

  let { projectId, agentId, task, compact = false }: Props = $props();

  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const quotaFrom = quotaSources(getMachinesStore());
  const commands = getCommandsStore();
  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const router = getRouter();
  const projects = getProjectsStore();
  const camera = getViewportStore();

  const board = $derived(boards.get(projectId));

  $effect(() => {
    board.ensureLoaded();
  });

  const chat = $derived(
    agentChatData(
      agents,
      settings,
      board,
      commands,
      agentId,
      projectId,
      uploads,
      () => projects.machineOf(projectId),
      quotaFrom.name,
    ),
  );

  function openItem(itemId: ItemId) {
    const item = board.items.get(itemId);
    if (item) router.navigate(itemPath(projectId, item));
  }

  const actions = $derived(
    agentChatActions(
      agents,
      board,
      commands,
      agentId,
      projectId,
      openItem,
      (next: AgentId) => {
        router.navigate(chatViewPath(next));
      },
      agentUploadActions(board, agents, uploads, projectId, agentId),
      chatFileLinks(board, projects, projectId, () => camera.worldCentre, openItem),
      () => {
        settings.loadQuotaFrom(quotaFrom.online());
      },
    ),
  );

  let pageVisible = $state(document.visibilityState === 'visible');

  // The chat is on screen: every turn it finishes while the page is shown is seen.
  $effect(() => {
    if (!pageVisible || chat.agent.lastActivityAt === null) return;
    untrack(() => {
      agents.markSeen(agentId);
    });
  });
</script>

<svelte:document
  onvisibilitychange={() => {
    pageVisible = document.visibilityState === 'visible';
  }}
/>

<div class="chat">
  <AgentChat {chat} {actions} variant="fullscreen" {compact} header={false} {task} />
</div>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 720px;
    margin: 0 auto;
  }
</style>
