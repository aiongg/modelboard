<script lang="ts">
  import type { NoteItem } from '@modelboard/shared';
  import RailNote from '../components/molecules/RailNote.svelte';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<NoteItem> = $props();
</script>

<div class="body">
  <RailNote
    note={ctx.note(card)}
    editing={card.data.text === ''}
    onTextChange={(text: string) => {
      ctx.onNoteText(card.id, text);
    }}
    onTextCommit={() => {
      ctx.onNoteCommit(card.id);
    }}
    onFull={(full: boolean) => {
      ctx.onNoteFull(card.id, full);
    }}
    onFolded={(folded: boolean) => {
      ctx.onNoteFolded(card.id, folded);
    }}
  />
</div>

<style>
  .body {
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
  }
</style>
