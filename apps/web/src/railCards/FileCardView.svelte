<script lang="ts">
  import type { FileItem } from '@modelboard/shared';
  import RailFile from '../components/organisms/RailFile.svelte';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<FileItem> = $props();
</script>

<RailFile
  files={ctx.files}
  actions={ctx.fileActions}
  rootName={ctx.rootName}
  path={card.data.path}
  range={card.data.selection ??
    (card.data.line ? { from: card.data.line, to: card.data.line } : null)}
  onQuote={ctx.onQuote}
/>
