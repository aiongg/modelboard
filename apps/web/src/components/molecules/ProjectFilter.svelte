<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import type { ProjectId } from '@modelboard/shared';
  import { projectChoices } from '../../lib/core/homeList.ts';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import type { ProjectOptionView } from '../types.ts';

  /** A dropdown naming the project the list is narrowed to, with every project to pick from. */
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
    // A phone's keyboard would cover the list; search there is a tap away.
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
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={() => {
      if (open) close();
      else open = true;
    }}
  >
    {#if current}
      <span class="swatch" style:--project="var(--project-{current.color})"></span>
    {/if}
    <span class="label">{current?.name ?? 'All projects'}</span>
    <Icon icon={ChevronDown} size={16} />
  </button>
  <Popover {open} {anchor} {sheet} width="300px" label="Project" title="Project" onClose={close}>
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
    flex: 0 1 auto;
    min-width: 0;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    cursor: pointer;
  }

  .toggle.touch {
    min-height: 48px;
    font-size: var(--text-md);
  }

  .toggle:hover {
    background: var(--color-surface-hover);
  }

  .label,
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
