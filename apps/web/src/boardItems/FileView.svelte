<script lang="ts">
  import {
    FILE_SIDEBAR_DEFAULT,
    type FileItem,
    type FileSelection,
    type FileSidebar,
  } from '@modelboard/shared';
  import FileCard from './FileCard.svelte';
  import FileWindow from '../components/organisms/FileWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<FileItem> = $props();

  const fitWidth = $derived(ctx.onFileFitWidth);
</script>

{#if ctx.compact}
  <FileCard {item} {controls} {ctx} />
{:else}
  <FileWindow
    files={ctx.files}
    actions={ctx.fileActions}
    path={item.data.path}
    line={item.data.line ?? null}
    selection={item.data.selection ?? null}
    onSelect={(selection: FileSelection | null) => {
      ctx.onFileSelect(item.id, selection);
    }}
    rootName={ctx.workspaceName}
    {controls}
    onNavigate={(path: string, line: number | null) => {
      ctx.onFileNavigate(item.id, path, line);
    }}
    sidebar={item.data.sidebar ?? FILE_SIDEBAR_DEFAULT}
    onSidebar={(sidebar: FileSidebar) => {
      ctx.onFileSidebar(item.id, sidebar);
    }}
    onFitWidth={fitWidth === null
      ? undefined
      : (target: number, viewer: number) => {
          fitWidth(item.id, target, viewer);
        }}
    maxColumns={ctx.codeColumns}
    fit={item.data.fit ?? false}
    onFitDone={() => {
      ctx.onFileFitDone(item.id);
    }}
    onOpenInNewWindow={(path: string, line: number | null) => {
      ctx.onFileOpenInNewWindow(item.id, path, line);
    }}
    onOpenDiffWindow={(path: string) => {
      ctx.onFileOpenDiff(item.id, path);
    }}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
