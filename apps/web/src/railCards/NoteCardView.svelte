<script lang="ts">
  import type { NoteColor, NoteItem } from '@modelboard/shared';
  import StickyNote from '../components/molecules/StickyNote.svelte';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<NoteItem> = $props();
  const note = $derived(ctx.note(card));
</script>

<div class="body">
  <StickyNote
    {note}
    editing={!note.locked && (card.data.text === '' || note.edit)}
    compact={ctx.compact}
    onTextChange={(text: string) => {
      ctx.onNoteText(card.id, text);
    }}
    onTextCommit={() => {
      ctx.onNoteCommit(card.id);
    }}
    onFull={(full: boolean) => {
      ctx.onNoteFull(card.id, full);
    }}
    onColor={(color: NoteColor) => {
      ctx.onNoteColor(card.id, color);
    }}
    onPin={(pinned: boolean) => {
      ctx.onNotePin(card.id, pinned);
    }}
    onChat={(shown: boolean) => {
      ctx.onNoteChat(card.id, shown);
    }}
    onOpenLarge={() => {
      ctx.onNoteLarge(card);
    }}
    onDelete={note.brief
      ? undefined
      : () => {
          ctx.onNoteDelete(card);
        }}
  />
</div>

<style>
  .body {
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
  }
</style>
