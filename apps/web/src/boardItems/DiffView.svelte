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
    view={ctx.diffView(item.data)}
    data={item.data}
    onLoad={(data: DiffData) => {
      ctx.onDiffLoad(data, true);
    }}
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
