<script lang="ts">
  import type { AgentItem } from '@modelboard/shared';
  import AgentPreview from '../components/organisms/AgentPreview.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<AgentItem> = $props();

  const chat = $derived(ctx.agentChat(item.data.agentId));
  const actions = $derived(ctx.agentActions(item.data.agentId));
</script>

<AgentPreview
  {chat}
  {controls}
  meta={ctx.compact}
  excerpt={ctx.level === 'scan'}
  onLoad={actions.onLoad}
  onOpen={() => {
    ctx.onOpenItem(item.id);
  }}
/>
