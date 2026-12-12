<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import type { AgentId, ItemId, WorkspaceId } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import AgentChat from '../components/organisms/AgentChat.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { workspacePath } from '../lib/routing/routes.ts';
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
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData, quotaSources } from './agentChat.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import { backFromChat, itemPath } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    agentId: AgentId;
    /** Under the chat: the tab bar. */
    footer?: Snippet | undefined;
  }

  let { workspaceId, agentId, footer }: Props = $props();

  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const quotaFrom = quotaSources(getMachinesStore());
  const commands = getCommandsStore();
  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const router = getRouter();
  const devicePrefs = getDevicePrefsStore();

  const board = $derived(boards.get(workspaceId));
  const chat = $derived(
    agentChatData(
      agents,
      settings,
      board,
      commands,
      agentId,
      workspaceId,
      uploads,
      () => workspaces.machineOf(workspaceId),
      quotaFrom.name,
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
        settings.loadQuotaFrom(quotaFrom.online());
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
    backFromChat(router, workspaceId);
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
    router.navigate(workspacePath(workspaceId), { replace: true });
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
