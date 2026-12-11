<script lang="ts">
  import type { AgentItem } from '@modelboard/shared';
  import AgentPreview from '../components/organisms/AgentPreview.svelte';
  import AgentWindow from '../components/organisms/AgentWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<AgentItem> = $props();

  const chat = $derived(ctx.agentChat(item.data.agentId));
  const actions = $derived(ctx.agentActions(item.data.agentId));
</script>

{#if ctx.compact}
  <AgentPreview
    {chat}
    {controls}
    onLoad={actions.onLoad}
    onOpen={() => {
      ctx.onOpenAgent(item.data.agentId);
    }}
  />
{:else}
  <AgentWindow
    {chat}
    {actions}
    {controls}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
