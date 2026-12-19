<script lang="ts">
  import type { NoteColor } from '@modelboard/shared';
  import StickyNote from '../components/molecules/StickyNote.svelte';
  import type { RailNoteView } from '../components/types.ts';
  import { escape } from '../lib/actions/escape.ts';

  /** A note large, under the task header over the chat and the rail, as mockups show. */
  interface Props {
    /** Null: the note is not loaded yet, or gone. */
    note: RailNoteView | null;
    loading: boolean;
    onColor: (color: NoteColor) => void;
    onPin: (pinned: boolean) => void;
    onDelete?: (() => void) | undefined;
    onClose: () => void;
    /** Small screens: 48px tap targets. */
    compact?: boolean;
  }

  let { note, loading, onClose, compact = false, ...actions }: Props = $props();
</script>

<div
  class="full"
  {@attach escape(() => {
    onClose();
    return true;
  }, true)}
>
  {#if note}
    {#key note.id}
      <StickyNote {note} large {compact} {onClose} {...actions} />
    {/key}
  {:else}
    <p class="notice">{loading ? 'Loading…' : 'This note is not part of this task.'}</p>
  {/if}
</div>

<style>
  .full {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
  }

  .notice {
    margin: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
