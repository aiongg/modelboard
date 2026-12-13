<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import type { AgentId, ItemId, ProjectId } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import AgentChat from '../components/organisms/AgentChat.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { projectPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getCommandsStore,
    getDevicePrefsStore,
    getMachinesStore,
    getUploadsStore,
    getRouter,
    getSettingsStore,
    getViewportStore,
    getProjectsStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData, quotaSources } from './agentChat.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import { backFromChat, itemPath } from './itemRoutes.ts';

  interface Props {
    projectId: ProjectId;
    agentId: AgentId;
    /** Under the chat: the tab bar. */
    footer?: Snippet | undefined;
  }

  let { projectId, agentId, footer }: Props = $props();

  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const quotaFrom = quotaSources(getMachinesStore());
  const commands = getCommandsStore();
  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const router = getRouter();
  const devicePrefs = getDevicePrefsStore();

  const board = $derived(boards.get(projectId));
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
  const projects = getProjectsStore();
  const camera = getViewportStore();
  const actions = $derived(
    agentChatActions(
      agents,
      board,
      commands,
      agentId,
      projectId,
      openItem,
      agentUploadActions(board, agents, uploads, projectId, agentId),
      chatFileLinks(
        board,
        projects,
        projectId,
        agentId,
        () => camera.worldCentre,
        (itemId) => {
          const item = board.items.get(itemId);
          if (item) router.navigate(itemPath(projectId, item));
        },
      ),
      () => {
        settings.loadQuotaFrom(quotaFrom.online());
      },
    ),
  );

  /** An attached item opens full screen: a note's editor, or another agent's chat. */
  function openItem(itemId: ItemId) {
    const item = board.items.get(itemId);
    if (item) router.navigate(itemPath(projectId, item));
  }

  let pageVisible = $state(document.visibilityState === 'visible');

  // The chat is open full screen: every turn it finishes while the page is shown is seen.
  $effect(() => {
    if (!pageVisible || chat.agent.lastActivityAt === null) return;
    untrack(() => {
      agents.markSeen(agentId);
    });
  });

  function back() {
    backFromChat(router, projectId);
  }

  // A link to an agent this board doesn't have goes to the board, and the Chat tab forgets it.
  $effect(() => {
    if (board.loadState.kind !== 'ready' || agents.get(agentId)) return;
    const onBoard = [...board.items.values()].some(
      (i) => i.kind === 'agent' && i.data.agentId === agentId,
    );
    if (onBoard) return;
    untrack(() => {
      if (devicePrefs.lastChat?.agentId === agentId) devicePrefs.setLastChat(null);
    });
    router.navigate(projectPath(projectId), { replace: true });
  });
</script>

<svelte:document
  onvisibilitychange={() => {
    pageVisible = document.visibilityState === 'visible';
  }}
/>

<svelte:head>
  <title>{chat.agent.title} · Modelboard</title>
</svelte:head>

<ItemFullscreen {footer}>
  <AgentChat {chat} {actions} variant="fullscreen" compact>
    {#snippet leading()}
      <IconButton icon={ArrowLeft} label="Back" size="sm" onclick={back} />
    {/snippet}
  </AgentChat>
</ItemFullscreen>
