<script lang="ts">
  import type { DiffItem } from '@modelboard/shared';
  import DiffPreview from '../components/organisms/DiffPreview.svelte';
  import type { DiffRange } from '../lib/ports/diffGateway.ts';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<DiffItem> = $props();
</script>

<DiffPreview
  list={ctx.diffView(item.data).list}
  data={item.data}
  onLoad={(range: DiffRange) => {
    ctx.onDiffLoad({ ...item.data, ...range }, false);
  }}
  {controls}
  onOpen={() => {
    ctx.onOpenItem(item.id);
  }}
/>
