<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import type { AgentId, ItemId, WorkspaceId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import AgentChat from '../components/organisms/AgentChat.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { workspacePath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getCommandsStore,
    getUploadsStore,
    getRouter,
    getSettingsStore,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData } from './agentChat.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import { backToBoard, itemPath } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    agentId: AgentId;
  }

  let { workspaceId, agentId }: Props = $props();

  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const commands = getCommandsStore();
  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const router = getRouter();

  const board = $derived(boards.get(workspaceId));
  const chat = $derived(
    agentChatData(agents, settings, board, commands, agentId, workspaceId, uploads, () =>
      workspaces.machineOf(workspaceId),
    ),
  );
  const workspaces = getWorkspacesStore();
  const camera = getViewportStore();
  const actions = $derived(
    agentChatActions(
      agents,
      board,
      commands,
      agentId,
      workspaceId,
      openItem,
      agentUploadActions(board, agents, uploads, workspaceId, agentId),
      chatFileLinks(
        board,
        workspaces,
        workspaceId,
        agentId,
        () => camera.worldCentre,
        (itemId) => {
          const item = board.items.get(itemId);
          if (item) router.navigate(itemPath(workspaceId, item));
        },
      ),
      () => {
        void settings.loadQuota(workspaces.machineOf(workspaceId));
      },
    ),
  );

  /** An attached item opens full screen: a note's editor, or another agent's chat. */
  function openItem(itemId: ItemId) {
    const item = board.items.get(itemId);
    if (item) router.navigate(itemPath(workspaceId, item));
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
    backToBoard(router, workspaceId);
  }

  // A link to an agent this board doesn't have goes to the board.
  $effect(() => {
    if (board.loadState.kind !== 'ready' || agents.get(agentId)) return;
    const onBoard = [...board.items.values()].some(
      (i) => i.kind === 'agent' && i.data.agentId === agentId,
    );
    if (!onBoard) router.navigate(workspacePath(workspaceId), { replace: true });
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

<ItemFullscreen>
  <AgentChat {chat} {actions} variant="fullscreen" compact>
    {#snippet leading()}
      <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={back} />
    {/snippet}
  </AgentChat>
</ItemFullscreen>
