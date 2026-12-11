<script lang="ts">
  import { DEFAULT_AGENT_TITLE, DEFAULT_SETTINGS, type AgentItem } from '@modelboard/shared';
  import AgentWindow from '../components/organisms/AgentWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<AgentItem> = $props();

  // The agent normally arrives with its window; until then the window shows defaults.
  const agent = $derived(ctx.agent(item.data.agentId));
</script>

<AgentWindow
  title={agent?.title ?? DEFAULT_AGENT_TITLE}
  status={agent?.status ?? 'idle'}
  model={ctx.modelName(agent?.model ?? DEFAULT_SETTINGS.defaultModel)}
  effort={agent?.effort ?? DEFAULT_SETTINGS.defaultEffort}
  {controls}
  onClose={() => {
    ctx.onDelete(item.id);
  }}
/>
