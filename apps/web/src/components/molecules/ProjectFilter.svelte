<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import type { ProjectId } from '@modelboard/shared';
  import { projectChoices } from '../../lib/core/homeList.ts';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import type { ProjectOptionView } from '../types.ts';

  /**
   * A square button showing the project the list is narrowed to (its key, or a grid for all),
   * opening a picker of every project.
   */
  interface Props {
    projects: readonly ProjectOptionView[];
    /** The project picked; null for all. */
    value: ProjectId | null;
    onChange: (id: ProjectId | null) => void;
    /** Opens as a bottom sheet with finger-sized rows. */
    sheet?: boolean;
  }

  let { projects, value, onChange, sheet = false }: Props = $props();

  let open = $state(false);
  let query = $state('');
  let anchor = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();

  const current = $derived(projects.find((p) => p.id === value) ?? null);
  const choices = $derived(projectChoices(projects, query));

  $effect(() => {
    // The sheet's dialog focuses its first field itself.
    if (open && !sheet) input?.focus();
  });

  function close() {
    open = false;
    query = '';
  }

  function pick(id: ProjectId | null) {
    onChange(id);
    close();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    const first = choices.recent[0] ?? choices.rest[0];
    if (!first) return;
    event.preventDefault();
    pick(first.id);
  }
</script>

{#snippet row(id: ProjectId | null, label: string, project: ProjectOptionView | null)}
  <button
    type="button"
    class="option"
    class:touch={sheet}
    aria-pressed={value === id}
    onclick={() => {
      pick(id);
    }}
  >
    {#if project}
      <span class="swatch" style:--project="var(--project-{project.color})"></span>
    {/if}
    <span class="name">{label}</span>
    {#if project}<span class="key">{project.key}</span>{/if}
    <span class="check">
      {#if value === id}<Icon icon={Check} size={16} />{/if}
    </span>
  </button>
{/snippet}

<span class="filter" bind:this={anchor}>
  <button
    type="button"
    class="toggle"
    class:touch={sheet}
    class:on={current !== null}
    style:--project={current ? `var(--project-${current.color})` : undefined}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-label={current ? `Project: ${current.name}` : 'All projects'}
    title={current ? `Project: ${current.name}` : 'All projects'}
    onclick={() => {
      if (open) close();
      else open = true;
    }}
  >
    {#if current}
      <span class="toggle-key">{current.key}</span>
    {:else}
      <Icon icon={LayoutGrid} size={sheet ? 20 : 16} />
    {/if}
  </button>
  <Popover
    {open}
    {anchor}
    {sheet}
    width="300px"
    label="Project"
    title="Show tasks from"
    onClose={close}
  >
    <div class="picker">
      <div class="find">
        <TextInput
          type="search"
          placeholder="Find a project"
          aria-label="Find a project"
          bind:element={input}
          bind:value={query}
          onkeydown={onKeydown}
        />
      </div>
      <div class="options">
        {#if query.trim() === ''}
          {@render row(null, 'All projects', null)}
          <hr class="divider" />
        {/if}
        {#each choices.recent as project (project.id)}
          {@render row(project.id, project.name, project)}
        {/each}
        {#if choices.recent.length > 0 && choices.rest.length > 0}
          <hr class="divider" />
        {/if}
        {#each choices.rest as project (project.id)}
          {@render row(project.id, project.name, project)}
        {/each}
        {#if choices.recent.length === 0 && choices.rest.length === 0}
          <p class="empty">No project matches.</p>
        {/if}
      </div>
    </div>
  </Popover>
</span>

<style>
  .filter {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--control-size-sm);
    height: var(--control-size-sm);
    padding: 0 var(--space-1);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-ink-muted);
    cursor: pointer;
  }

  .toggle.touch {
    min-width: 48px;
    height: 48px;
  }

  .toggle:hover {
    background: var(--color-surface-hover);
  }

  .toggle.on {
    border-color: transparent;
    background: color-mix(in srgb, var(--project) 14%, transparent);
    color: var(--project);
  }

  .toggle-key {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .swatch {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background: var(--project);
  }

  .picker {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }

  .find {
    flex: none;
    padding: var(--space-2);
  }

  .options {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    padding: 0 var(--space-2) var(--space-2);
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
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .option.touch {
    min-height: 48px;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .name {
    flex: 1;
  }

  .key {
    flex: none;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .check {
    display: inline-flex;
    flex: none;
    width: 16px;
    color: var(--color-accent);
  }

  .divider {
    flex: none;
    width: 100%;
    margin: var(--space-1) 0;
    border: 0;
    border-top: 1px solid var(--color-border);
  }

  .empty {
    margin: 0;
    padding: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
