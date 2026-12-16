<script lang="ts">
  import type { FolderId, FolderNode } from '@modelboard/shared';
  import NoticeBar from '../components/molecules/NoticeBar.svelte';
  import EditGroups from '../components/organisms/EditGroups.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type { GroupNodeView } from '../components/types.ts';
  import { boardPath } from '../lib/routing/routes.ts';
  import { getProjectFoldersStore, getProjectsStore, getRouter } from '../lib/state/context.ts';
  import type { FolderViewNode } from '../lib/state/projectFoldersStore.svelte.ts';

  interface Props {
    /** Small screens: full screen over the page. Large screens: in the side nav's place. */
    compact?: boolean;
  }

  let { compact = false }: Props = $props();

  const folders = getProjectFoldersStore();
  const projects = getProjectsStore();
  const router = getRouter();

  const viewOf = (node: FolderViewNode): GroupNodeView =>
    node.kind === 'folder'
      ? { kind: 'folder', id: node.id, name: node.name, children: node.children.map(viewOf) }
      : {
          kind: 'project',
          id: node.id,
          projectKey: node.project.key,
          color: node.project.color,
          name: projects.label(node.project),
          machineName: projects.machineLabel(projects.computerOf(node.project.id)),
          folderId: node.folderId,
        };

  const groups = $derived(folders.view.groups.map(viewOf));
  const ungrouped = $derived(folders.view.ungrouped.map(viewOf));

  /** The last delete, with its Undo, for a few seconds. */
  let notice = $state.raw<{ id: number; text: string; undo: () => void } | null>(null);
  let noticeSeq = 0;

  function remove(id: FolderId, name: string) {
    const undo = folders.remove(id);
    notice = { id: ++noticeSeq, text: `Deleted “${name}”. Its contents moved up a level.`, undo };
  }

  /** Back where the owner came from; home after a deep link. */
  function done() {
    if (router.from !== null) router.back();
    else router.navigate(boardPath(), { replace: true });
  }
</script>

{#snippet editor()}
  <EditGroups
    {groups}
    {ungrouped}
    {compact}
    onNewFolder={() => folders.createFolder(null)}
    onRename={(id: FolderId, name: string) => {
      folders.rename(id, name);
    }}
    onDelete={remove}
    canMove={(node: FolderNode, parentId: FolderId | null) => folders.canMove(node, parentId)}
    onMove={(node: FolderNode, parentId: FolderId | null, before: FolderNode | null) => {
      folders.move(node, parentId, before);
    }}
    onShift={(node: FolderNode, dir: -1 | 1) => {
      folders.shift(node, dir);
    }}
    nameDraft={(id: FolderId) => folders.nameDraft(id)}
    onNameDraft={(id: FolderId, text: string) => {
      folders.setNameDraft(id, text);
    }}
    onClearNameDraft={(id: FolderId) => {
      folders.clearNameDraft(id);
    }}
    onDone={done}
  />
  <!-- Inside the full screen on phones, so it shows over it. -->
  {#if notice}
    {@const shown = notice}
    {#key shown.id}
      <NoticeBar
        text={shown.text}
        actionLabel="Undo"
        onAction={() => {
          const { undo } = shown;
          notice = null;
          undo();
        }}
        onDismiss={() => {
          notice = null;
        }}
      />
    {/key}
  {/if}
{/snippet}

{#if compact}
  <ItemFullscreen>{@render editor()}</ItemFullscreen>
{:else}
  {@render editor()}
{/if}
