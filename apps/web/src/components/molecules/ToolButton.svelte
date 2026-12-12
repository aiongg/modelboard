<script lang="ts">
  import type { KeyLabel } from '../../lib/core/shortcuts.ts';
  import type { ToolDefinition } from '../types.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import Tooltip from '../atoms/Tooltip.svelte';

  interface Props {
    tool: ToolDefinition<string>;
    /** The tool's shortcut as bound now. */
    keys?: KeyLabel | null;
    active?: boolean;
    /** Roving tabindex inside the toolbar: only one tool is in the tab order. */
    tabindex?: 0 | -1;
    onActivate: () => void;
  }

  let { tool, keys = null, active = false, tabindex = 0, onActivate }: Props = $props();
</script>

<Tooltip text={tool.label} shortcut={keys?.text}>
  <IconButton
    icon={tool.icon}
    label={tool.label}
    {active}
    variant={tool.variant ?? 'ghost'}
    {tabindex}
    aria-keyshortcuts={keys?.aria}
    data-tool={tool.id}
    onclick={onActivate}
  />
</Tooltip>
