<script lang="ts">
  import type { NoteColor, NoteItem } from '@modelboard/shared';
  import StickyNote from '../components/molecules/StickyNote.svelte';
  import { itemLabel } from '../lib/core/itemChips.ts';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<NoteItem> = $props();
  const note = $derived(ctx.note(card));
  const quote = $derived(ctx.onQuote);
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
    onColor={(color: NoteColor) => {
      ctx.onNoteColor(card.id, color);
    }}
    onPin={(pinned: boolean) => {
      ctx.onNotePin(card.id, pinned);
    }}
    onOpenLarge={() => {
      ctx.onNoteLarge(card);
    }}
    onQuote={quote
      ? () => {
          quote({
            source: { kind: 'resource', id: card.id, title: itemLabel(card).title },
            text: '',
          });
        }
      : undefined}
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
