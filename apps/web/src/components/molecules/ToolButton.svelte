<script lang="ts">
  import type { ToolDefinition } from '../types.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import Tooltip from '../atoms/Tooltip.svelte';

  interface Props {
    tool: ToolDefinition<string>;
    active?: boolean;
    /** Roving tabindex inside the toolbar: only one tool is in the tab order. */
    tabindex?: 0 | -1;
    onActivate: () => void;
  }

  let { tool, active = false, tabindex = 0, onActivate }: Props = $props();
</script>

<Tooltip text={tool.label} shortcut={tool.shortcut}>
  <IconButton
    icon={tool.icon}
    label={tool.label}
    {active}
    variant={tool.variant ?? 'ghost'}
    {tabindex}
    aria-keyshortcuts={tool.shortcut || undefined}
    data-tool={tool.id}
    onclick={onActivate}
  />
</Tooltip>
