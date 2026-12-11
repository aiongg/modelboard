<script lang="ts">
  import {
    FILE_SIDEBAR_DEFAULT,
    type FileItem,
    type FileSelection,
    type FileSidebar,
  } from '@modelboard/shared';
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
    onNavigate={(path: string, line: number | null) => {
      ctx.onFileNavigate(item.id, path, line);
    }}
    sidebar={item.data.sidebar ?? FILE_SIDEBAR_DEFAULT}
    onSidebar={(sidebar: FileSidebar) => {
      ctx.onFileSidebar(item.id, sidebar);
    }}
    onFitWidth={(target: number, viewer: number) => {
      ctx.onFileFitWidth(item.id, target, viewer);
    }}
    maxColumns={ctx.codeColumns}
    fit={item.data.fit ?? false}
    onFitDone={() => {
      ctx.onFileFitDone(item.id);
    }}
    onOpenInNewWindow={(path: string, line: number | null) => {
      ctx.onFileOpenInNewWindow(item.id, path, line);
    }}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
