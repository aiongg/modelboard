<script lang="ts">
  import type { AgentItem } from '@modelboard/shared';
  import ActivityOutline from '../components/molecules/ActivityOutline.svelte';
  import AgentPreview from '../components/organisms/AgentPreview.svelte';
  import AgentWindow from '../components/organisms/AgentWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<AgentItem> = $props();

  const chat = $derived(ctx.agentChat(item.data.agentId));
  const actions = $derived(ctx.agentActions(item.data.agentId));
</script>

<div class="frame">
  {#if ctx.compact}
    <AgentPreview
      {chat}
      {controls}
      onLoad={actions.onLoad}
      onOpen={() => {
        ctx.onOpenItem(item.id);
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
  <ActivityOutline activity={chat.activity} />
</div>

<style>
  .frame {
    position: relative;
    width: 100%;
    height: 100%;
  }
</style>
