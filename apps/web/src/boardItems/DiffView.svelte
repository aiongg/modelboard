<script lang="ts">
  import type { DiffData, DiffItem } from '@modelboard/shared';
  import DiffCard from './DiffCard.svelte';
  import DiffWindow from '../components/organisms/DiffWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<DiffItem> = $props();
</script>

{#if ctx.compact}
  <DiffCard {item} {controls} {ctx} />
{:else}
  <DiffWindow
    source={ctx.diff}
    data={item.data}
    {controls}
    onChange={(change: Partial<DiffData>) => {
      ctx.onDiffChange(item.id, change);
    }}
    onOpenFile={(path: string) => {
      ctx.onDiffOpenFile(item.id, path);
    }}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
