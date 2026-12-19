<script lang="ts">
  import type { DiffData, DiffItem } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import DiffViewer from '../components/organisms/DiffViewer.svelte';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<DiffItem> = $props();

  // Browsing the diff (another file, other branches) stays in this view; the card keeps its data.
  let data = $state<DiffData>(untrack(() => card.data));
</script>

<div class="body">
  <DiffViewer
    view={ctx.diffView(data)}
    {data}
    onLoad={ctx.onDiffLoad}
    onChange={(change: Partial<DiffData>) => {
      data = { ...data, ...change };
    }}
    onOpenFile={(path: string) => {
      ctx.onOpen({ kind: 'file', path });
    }}
    onQuote={ctx.onQuote}
  />
</div>

<style>
  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
