<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import type { AgentId, WorkspaceId } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import AgentChat from '../components/organisms/AgentChat.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { workspacePath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getRouter,
    getSettingsStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData } from './agentChat.ts';
  import { backToBoard } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    agentId: AgentId;
  }

  let { workspaceId, agentId }: Props = $props();

  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const boards = getBoardStores();
  const router = getRouter();

  const chat = $derived(agentChatData(agents, settings, agentId, workspaceId));
  const actions = $derived(agentChatActions(agents, agentId));
  const board = $derived(boards.get(workspaceId));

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
