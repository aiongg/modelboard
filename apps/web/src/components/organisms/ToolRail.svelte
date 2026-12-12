<script lang="ts" generics="Id extends string">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileSearch from '@lucide/svelte/icons/file-search';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import { tick } from 'svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Panel from '../atoms/Panel.svelte';
  import Popover from '../atoms/Popover.svelte';
  import Tooltip from '../atoms/Tooltip.svelte';
  import ToolButton from '../molecules/ToolButton.svelte';
  import type { KeyLabel, ShortcutId } from '../../lib/core/shortcuts.ts';
  import type { ToolDefinition } from '../types.ts';

  interface Props {
    tools: readonly ToolDefinition<Id>[];
    /** How each shortcut is bound now, for tooltips. */
    keys: (id: ShortcutId) => KeyLabel | null;
    activeToolId?: Id | null;
    onSelect: (id: Id) => void;
    /** Shows the Tidy button, set apart below the item tools. */
    onTidy?: (() => void) | undefined;
    /** Adds Reflow to a menu beside the Tidy button. */
    onReflow?: (() => void) | undefined;
    /** Shows the Arrange into screens button in the Tidy button's place, without the menu. */
    onArrangeScreens?: (() => void) | undefined;
    /** Shows the Go to file button, right after the item tools. */
    onSearch?: () => void;
  }

  let {
    tools,
    keys,
    activeToolId = null,
    onSelect,
    onTidy,
    onReflow,
    onArrangeScreens,
    onSearch,
  }: Props = $props();

  const TIDY: ToolDefinition<'tidy'> = {
    id: 'tidy',
    label: 'Tidy windows',
    icon: LayoutGrid,
    shortcut: null,
  };
  const SCREENS: ToolDefinition<'tidy'> = {
    id: 'tidy',
    label: 'Arrange into screens',
    icon: LayoutGrid,
    shortcut: null,
  };
  /** The Tidy button's place: Arrange into screens, or Tidy with its menu. */
  const arrange = $derived(
    onArrangeScreens
      ? { tool: SCREENS, run: onArrangeScreens }
      : onTidy && { tool: TIDY, run: onTidy },
  );
  const SEARCH: ToolDefinition<'search'> = {
    id: 'search',
    label: 'Go to file',
    icon: FileSearch,
    shortcut: 'goToFile',
  };
  const searchIndex = $derived(tools.length);
  const tidyIndex = $derived(tools.length + (onSearch ? 1 : 0));
  const menuIndex = $derived(tidyIndex + (arrange ? 1 : 0));
  const buttonCount = $derived(menuIndex + (arrange?.tool === TIDY && onReflow ? 1 : 0));

  let menuOpen = $state(false);
  let menuAnchor = $state<HTMLElement>();
  let menu = $state<HTMLElement>();

  const menuItems = (): HTMLButtonElement[] => [
    ...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
  ];

  async function openMenu() {
    menuOpen = true;
    await tick();
    menuItems()[0]?.focus();
  }

  function closeMenu(refocus: boolean) {
    menuOpen = false;
    if (refocus) menuAnchor?.querySelector('button')?.focus();
  }

  function choose(action: (() => void) | undefined) {
    closeMenu(true);
    action?.();
  }

  // Menu pattern: arrows and Home/End move between items; Escape closes and returns to the toggle.
  function onMenuKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    const items = menuItems();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'ArrowDown'
        ? current + 1
        : event.key === 'ArrowUp'
          ? current - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[(next + items.length) % items.length]?.focus();
  }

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
        keys={tool.shortcut && keys(tool.shortcut)}
        active={tool.id === activeToolId}
        tabindex={index === focusIndex ? 0 : -1}
        onActivate={() => {
          focusIndex = index;
          onSelect(tool.id);
        }}
      />
    {/each}
    {#if onSearch}
      <ToolButton
        tool={SEARCH}
        keys={keys('goToFile')}
        tabindex={focusIndex === searchIndex ? 0 : -1}
        onActivate={() => {
          focusIndex = searchIndex;
          onSearch();
        }}
      />
    {/if}
    {#if arrange}
      <span class="divider" role="separator"></span>
      <ToolButton
        tool={arrange.tool}
        tabindex={focusIndex === tidyIndex ? 0 : -1}
        onActivate={() => {
          focusIndex = tidyIndex;
          arrange.run();
        }}
      />
      {#if onTidy && onReflow && arrange.tool === TIDY}
        <span class="menu-anchor" bind:this={menuAnchor}>
          <Tooltip text="More ways to arrange">
            <IconButton
              icon={ChevronDown}
              size="sm"
              label="More ways to arrange"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              data-tool="arrange-menu"
              tabindex={focusIndex === menuIndex ? 0 : -1}
              onclick={() => {
                focusIndex = menuIndex;
                if (menuOpen) closeMenu(false);
                else void openMenu();
              }}
            />
          </Tooltip>
          <Popover
            open={menuOpen}
            anchor={menuAnchor}
            width="240px"
            label="Arrange windows"
            onClose={() => {
              closeMenu(false);
            }}
          >
            <div
              class="menu"
              role="menu"
              aria-label="Arrange windows"
              tabindex="-1"
              bind:this={menu}
              onkeydown={onMenuKeydown}
            >
              <button
                type="button"
                class="item"
                role="menuitem"
                onclick={() => {
                  choose(onTidy);
                }}
              >
                <span>Tidy</span>
                <span class="detail">Line up and space windows where they are</span>
              </button>
              <button
                type="button"
                class="item"
                role="menuitem"
                onclick={() => {
                  choose(onReflow);
                }}
              >
                <span>Reflow by agent</span>
                <span class="detail">Group each agent with its helpers and notes</span>
              </button>
            </div>
          </Popover>
        </span>
      {/if}
    {/if}
  </Panel>
</div>

<style>
  .rail {
    display: contents;
  }

  .menu-anchor {
    position: relative;
    display: inline-flex;
  }

  .menu {
    display: flex;
    flex-direction: column;
    padding: var(--space-1);
  }

  .item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    width: 100%;
    min-height: max(var(--control-size-sm), var(--touch-min, 0px));
    padding: var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .item:hover,
  .item:focus-visible {
    background: var(--color-surface-hover);
  }

  .detail {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  /* Sets the primary tools (Agent) apart from the rest. */
  .divider {
    width: 60%;
    height: 1px;
    margin: var(--space-1) 0;
    background: var(--color-border);
  }
</style>
