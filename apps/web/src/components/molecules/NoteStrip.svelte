<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { NoteColor } from '@modelboard/shared';
  import Icon from '../atoms/Icon.svelte';

  /** A note shown on its task's chat: one line in its colour that opens it in the panel. */
  interface Props {
    title: string;
    color: NoteColor;
    /** Top-level list items or `###` headings; 0: not shown. */
    items: number;
    /** When it last changed: "2h". */
    age: string;
    onOpen: () => void;
  }

  let { title, color, items, age, onOpen }: Props = $props();

  const meta = $derived(
    items > 0 ? `${String(items)} ${items === 1 ? 'item' : 'items'} · ${age}` : age,
  );
</script>

<button type="button" class="strip" style:--note-bg="var(--note-{color})" onclick={onOpen}>
  <span class="title">{title}</span>
  <span class="meta">{meta}</span>
  <Icon icon={ChevronRight} size={16} />
</button>

<style>
  .strip {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--touch-min, 36px);
    margin: var(--space-2) var(--space-3) 0;
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    border: 1px solid var(--note-grip);
    border-radius: var(--radius-md);
    background: var(--note-bg);
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    flex: none;
    font-size: var(--text-xs);
    opacity: 0.7;
  }
</style>
