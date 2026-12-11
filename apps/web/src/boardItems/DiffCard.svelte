<script lang="ts">
  import type { DiffItem } from '@modelboard/shared';
  import DiffPreview from '../components/organisms/DiffPreview.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<DiffItem> = $props();
</script>

<DiffPreview
  source={ctx.diff}
  data={item.data}
  {controls}
  onOpen={() => {
    ctx.onOpenItem(item.id);
  }}
/>
