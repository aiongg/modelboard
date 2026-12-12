<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { SettingsSectionView } from '../types.ts';

  interface Props {
    /** Filling a small screen: the list of sections and a section are separate views. */
    compact: boolean;
    sections: readonly SettingsSectionView[];
    /** The section shown; null shows the list alone, on a small screen. */
    current: string | null;
    /** Last load or save failure. */
    error: string | null;
    onSelect: (id: string) => void;
    /** From a section to the list, on a small screen. */
    onBack: () => void;
    onClose: () => void;
    /** The settings of the section shown. */
    children: Snippet;
  }

  let { compact, sections, current, error, onSelect, onBack, onClose, children }: Props = $props();

  const section = $derived(sections.find((s) => s.id === current));
</script>

{#snippet list()}
  <nav class="list" aria-label="Settings sections">
    {#each sections as item (item.id)}
      <button
        type="button"
        class="row"
        aria-current={!compact && item.id === current ? 'page' : undefined}
        onclick={() => {
          onSelect(item.id);
        }}
      >
        <Icon icon={item.icon} size={compact ? 20 : 16} />
        <span class="name">{item.label}</span>
        {#if compact}<Icon icon={ChevronRight} size={16} />{/if}
      </button>
    {/each}
  </nav>
{/snippet}

{#snippet content()}
  <div class="content">
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if !compact && section}<h2 class="heading">{section.label}</h2>{/if}
    {#if section}{@render children()}{/if}
  </div>
{/snippet}

<header class="header" class:compact>
  {#if compact}
    <IconButton
      icon={ArrowLeft}
      label={section ? 'Back to settings' : 'Back to the board'}
      size="sm"
      onclick={section ? onBack : onClose}
    />
  {/if}
  <h1 class="title">{compact && section ? section.label : 'Settings'}</h1>
  {#if !compact}
    <IconButton icon={X} label="Close settings" size="sm" onclick={onClose} />
  {/if}
</header>

{#if !compact}
  <div class="columns">
    {@render list()}
    {#key current}{@render content()}{/key}
  </div>
{:else if section}
  {@render content()}
{:else}
  {#if error}<p class="error list-error" role="alert">{error}</p>{/if}
  {@render list()}
{/if}

<style>
  .header {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    height: var(--topbar-height);
    padding: 0 var(--space-2) 0 var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .header.compact {
    padding-left: var(--space-2);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .columns {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .list {
    display: flex;
    flex-direction: column;
    overflow-y: auto;
  }

  .columns .list {
    flex-shrink: 0;
    gap: var(--space-1);
    width: 220px;
    padding: var(--space-2);
    border-right: 1px solid var(--color-border);
  }

  .row {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-4);
    border: 0;
    border-bottom: 1px solid var(--color-border);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-md);
    text-align: left;
    cursor: pointer;
  }

  .columns .row {
    gap: var(--space-2);
    padding: var(--space-2);
    border-bottom: 0;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
  }

  .row:hover,
  .row[aria-current='page'] {
    background: var(--color-surface-hover);
  }

  .row[aria-current='page'] {
    font-weight: var(--weight-medium);
  }

  .name {
    flex: 1;
  }

  .content {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    flex: 1;
    min-width: 0;
    min-height: 0;
    padding: var(--space-4) var(--space-4) calc(var(--space-4) + var(--keyboard-safe-bottom, 0px));
    overflow-y: auto;
  }

  .heading {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }

  .list-error {
    padding: var(--space-3) var(--space-4) 0;
  }
</style>
