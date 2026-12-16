<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import type { GroupOptionView } from '../types.ts';

  /** The shown group's name with a chevron, opening the list of groups. */
  interface Props {
    /** The owner's groups (top-level folders), in order. */
    groups: readonly GroupOptionView[];
    /** The shown group: `all` or a group's id. */
    value: string;
    onChange: (id: string) => void;
    onEdit: () => void;
    /** Opens as a bottom sheet with finger-sized rows. */
    sheet?: boolean;
  }

  let { groups, value, onChange, onEdit, sheet = false }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  const name = $derived(
    value === 'all' ? 'All' : (groups.find((g) => g.id === value)?.name ?? 'All'),
  );

  function pick(id: string) {
    open = false;
    onChange(id);
  }
</script>

{#snippet option(id: string, label: string)}
  <button
    type="button"
    class="option"
    class:touch={sheet}
    aria-pressed={value === id}
    onclick={() => {
      pick(id);
    }}
  >
    <span class="label">{label}</span>
    <span class="check">
      {#if value === id}<Icon icon={Check} size={16} />{/if}
    </span>
  </button>
{/snippet}

<span class="switcher" bind:this={anchor}>
  <button
    type="button"
    class="toggle"
    class:touch={sheet}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-label="Group: {name}"
    onclick={() => {
      open = !open;
    }}
  >
    <span class="name">{name}</span>
    <Icon icon={ChevronDown} size={sheet ? 18 : 16} />
  </button>
  <Popover
    {open}
    {anchor}
    {sheet}
    width="260px"
    label="Group"
    title="Show group"
    onClose={() => {
      open = false;
    }}
  >
    <div class="options">
      {@render option('all', 'All')}
      {#each groups as group (group.id)}
        {@render option(group.id, group.name)}
      {/each}
      <hr class="divider" />
      <button
        type="button"
        class="option edit"
        class:touch={sheet}
        onclick={() => {
          open = false;
          onEdit();
        }}
      >
        <span class="label">Edit groups…</span>
      </button>
    </div>
  </Popover>
</span>

<style>
  .switcher {
    position: relative;
    display: inline-flex;
    min-width: 0;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    font-weight: 600;
    cursor: pointer;
  }

  .toggle.touch {
    height: 48px;
  }

  .toggle:hover {
    background: var(--color-surface-hover);
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .options {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-2);
  }

  .option {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .option.touch {
    min-height: 48px;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .edit {
    color: var(--color-accent);
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .check {
    display: inline-flex;
    flex: none;
    width: 16px;
    color: var(--color-accent);
  }

  .divider {
    width: 100%;
    margin: var(--space-1) 0;
    border: 0;
    border-top: 1px solid var(--color-border);
  }
</style>
