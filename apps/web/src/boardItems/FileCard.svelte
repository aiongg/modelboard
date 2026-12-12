<script lang="ts">
  import type { FileItem } from '@modelboard/shared';
  import FilePreview from '../components/organisms/FilePreview.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<FileItem> = $props();
</script>

<FilePreview
  files={ctx.files}
  actions={ctx.fileActions}
  path={item.data.path}
  rootName={ctx.workspaceName}
  {controls}
  onOpen={() => {
    ctx.onOpenItem(item.id);
  }}
/>
