<script lang="ts" generics="Id extends string">
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Panel from '../atoms/Panel.svelte';
  import ToolButton from '../molecules/ToolButton.svelte';
  import type { ToolDefinition } from '../types.ts';

  interface Props {
    tools: readonly ToolDefinition<Id>[];
    activeToolId?: Id | null;
    onSelect: (id: Id) => void;
    /** Shows the Arrange button, set apart below the item tools. */
    onTidy?: () => void;
  }

  let { tools, activeToolId = null, onSelect, onTidy }: Props = $props();

  const TIDY: ToolDefinition<'tidy'> = {
    id: 'tidy',
    label: 'Arrange windows',
    icon: LayoutGrid,
    shortcut: '',
  };
  const buttonCount = $derived(tools.length + (onTidy ? 1 : 0));

  let focusIndex = $state(0);
  let rail = $state<HTMLElement>();

  // Arrow keys move focus between tools (WAI-ARIA toolbar pattern); Tab leaves the rail.
  function onKeydown(event: KeyboardEvent) {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 || buttonCount === 0) return;
    event.preventDefault();
    focusIndex = (focusIndex + step + buttonCount) % buttonCount;
    rail?.querySelectorAll<HTMLButtonElement>('[data-tool]')[focusIndex]?.focus();
  }
</script>

<div class="rail" bind:this={rail}>
  <Panel
    direction="column"
    role="toolbar"
    aria-label="Tools"
    aria-orientation="vertical"
    onkeydown={onKeydown}
  >
    {#each tools as tool, index (tool.id)}
      {#if index > 0 && tools[index - 1]?.variant === 'primary' && tool.variant !== 'primary'}
        <span class="divider" role="separator"></span>
      {/if}
      <ToolButton
        {tool}
        active={tool.id === activeToolId}
        tabindex={index === focusIndex ? 0 : -1}
        onActivate={() => {
          focusIndex = index;
          onSelect(tool.id);
        }}
      />
    {/each}
    {#if onTidy}
      <span class="divider" role="separator"></span>
      <ToolButton
        tool={TIDY}
        tabindex={focusIndex === tools.length ? 0 : -1}
        onActivate={() => {
          focusIndex = tools.length;
          onTidy();
        }}
      />
    {/if}
  </Panel>
</div>

<style>
  .rail {
    display: contents;
  }

  /* Sets the primary tools (Agent) apart from the rest. */
  .divider {
    width: 60%;
    height: 1px;
    margin: var(--space-1) 0;
    background: var(--color-border);
  }
</style>
