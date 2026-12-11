<script lang="ts">
  import type { FileItem, FileSelection } from '@modelboard/shared';
  import FilePreview from '../components/organisms/FilePreview.svelte';
  import FileWindow from '../components/organisms/FileWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<FileItem> = $props();
</script>

{#if ctx.compact}
  <FilePreview
    source={ctx.files}
    path={item.data.path}
    rootName={ctx.workspaceName}
    {controls}
    onOpen={() => {
      ctx.onOpenItem(item.id);
    }}
  />
{:else}
  <FileWindow
    source={ctx.files}
    path={item.data.path}
    line={item.data.line ?? null}
    selection={item.data.selection ?? null}
    onSelect={(selection: FileSelection | null) => {
      ctx.onFileSelect(item.id, selection);
    }}
    rootName={ctx.workspaceName}
    {controls}
    onNavigate={(path: string) => {
      ctx.onFileNavigate(item.id, path);
    }}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
