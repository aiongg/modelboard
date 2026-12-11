<script lang="ts">
  import type { ItemId, WorkspaceId } from '@modelboard/shared';
  import NoteScreen from '../components/organisms/NoteScreen.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { splitNoteTitle } from '../lib/core/noteTitle.ts';
  import { agentPath, workspacePath } from '../lib/routing/routes.ts';
  import { getAgentsStore, getBoardStores, getRouter } from '../lib/state/context.ts';
  import { backToBoard } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    itemId: ItemId;
  }

  let { workspaceId, itemId }: Props = $props();

  const agents = getAgentsStore();
  const boards = getBoardStores();
  const router = getRouter();

  const board = $derived(boards.get(workspaceId));
  const note = $derived.by(() => {
    const item = board.items.get(itemId);
    return item?.kind === 'note' ? item : null;
  });
  const source = $derived(note?.data.source?.agentId ?? null);
  const sourceTitle = $derived(
    source !== null &&
      [...board.items.values()].some((i) => i.kind === 'agent' && i.data.agentId === source)
      ? (agents.get(source)?.title ?? null)
      : null,
  );

  const title = $derived((note && splitNoteTitle(note.data.text).title) ?? 'Note');

  // Set while this page deletes its note and leaves, so the redirect below stays out of the way.
  let deleting = false;

  function remove() {
    deleting = true;
    backToBoard(router, workspaceId);
    board.deleteItem(itemId);
  }

  // A link to a note this board doesn't have goes to the board.
  $effect(() => {
    if (board.loadState.kind !== 'ready' || note || deleting) return;
    router.navigate(workspacePath(workspaceId), { replace: true });
  });
</script>

<svelte:head>
  <title>{title} · Modelboard</title>
</svelte:head>

<ItemFullscreen background={note ? `var(--note-${note.data.color})` : undefined}>
  {#if note}
    <NoteScreen
      text={note.data.text}
      {sourceTitle}
      onSourceClick={() => {
        if (source !== null) router.navigate(agentPath(workspaceId, source));
      }}
      onTextChange={(text: string) => {
        board.editNoteText(itemId, text);
      }}
      onTextCommit={() => {
        board.commitText(itemId);
      }}
      onBack={() => {
        backToBoard(router, workspaceId);
      }}
      onDelete={remove}
    />
  {/if}
</ItemFullscreen>
