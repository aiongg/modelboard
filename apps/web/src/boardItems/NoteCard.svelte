<script lang="ts">
  import type { NoteItem } from '@modelboard/shared';
  import NotePreview from '../components/organisms/NotePreview.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<NoteItem> = $props();

  const source = $derived(item.data.source ? ctx.sourceAgentChip(item.data.source.agentId) : null);
</script>

<NotePreview
  text={item.data.text}
  color={item.data.color}
  {source}
  {controls}
  onOpen={() => {
    ctx.onOpenItem(item.id);
  }}
/>
