<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import IconButton from '../atoms/IconButton.svelte';
  import WorkspaceTab from '../molecules/WorkspaceTab.svelte';
  import type { WorkspaceView } from '../types.ts';

  interface Props {
    tabs: readonly WorkspaceView[];
    activeId: string | null;
    /** Narrow tabs for small screens. */
    compact: boolean;
    onSelect: (id: string) => void;
    onClose: (id: string) => void;
    onOpenFolder: () => void;
  }

  let { tabs, activeId, compact, onSelect, onClose, onOpenFolder }: Props = $props();

  let scroller = $state<HTMLElement>();

  $effect(() => {
    if (!activeId || !scroller) return;
    scroller
      .querySelector('[data-active]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  });
</script>

<div class="tabs" class:compact>
  <div class="scroller" role="tablist" aria-label="Open workspaces" bind:this={scroller}>
    {#each tabs as tab (tab.id)}
      <WorkspaceTab
        label={tab.label}
        path={tab.path}
        href={tab.href}
        active={tab.id === activeId}
        onSelect={() => {
          onSelect(tab.id);
        }}
        onClose={() => {
          onClose(tab.id);
        }}
      />
    {/each}
  </div>
  <span class="add">
    <IconButton icon={Plus} label="Open folder" size="sm" onclick={onOpenFolder} />
  </span>
</div>

<style>
  .tabs {
    display: flex;
    align-items: flex-end;
    flex: 0 1 auto;
    min-width: 0;
    height: 100%;
  }

  /* Tabs shrink to their minimum before the row starts to scroll. */
  .compact {
    --tab-min-width: 84px;
    --tab-max-width: 150px;
  }

  /* Scrolls sideways when the tabs don't fit; the + after it stays in view. */
  .scroller {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    height: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }

  .scroller::-webkit-scrollbar {
    display: none;
  }

  .add {
    display: inline-flex;
    align-self: center;
    flex: none;
    margin-left: var(--space-1);
  }
</style>
