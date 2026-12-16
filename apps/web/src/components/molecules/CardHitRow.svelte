<script lang="ts">
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import type { ProjectColor } from '@modelboard/shared';
  import Icon from '../atoms/Icon.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';

  /** A card of a task found by search; a tap opens the task with the card in its context rail. */
  interface Props {
    projectKey: string;
    color: ProjectColor;
    /** The task's path after the project key; null for a chat. */
    path: string | null;
    title: string;
    snippet: string;
    onSelect: () => void;
  }

  let { projectKey, color, path, title, snippet, onSelect }: Props = $props();
</script>

<button type="button" class="row" onclick={onSelect}>
  <ProjectKey {projectKey} {color} {path} />
  <span class="title">{title}</span>
  <span class="kind" title="Card"><Icon icon={StickyNote} size={14} /></span>
  {#if snippet !== ''}<span class="snippet">{snippet}</span>{/if}
</button>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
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

  .row:hover {
    background: var(--color-surface-hover);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .kind {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .snippet {
    flex: 1 0 100%;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
