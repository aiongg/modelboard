<script lang="ts">
  import type { NoteColor, NoteItem } from '@modelboard/shared';
  import NotePreview from '../components/organisms/NotePreview.svelte';
  import StickyNote from '../components/organisms/StickyNote.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<NoteItem> = $props();

  const source = $derived(item.data.source ? ctx.sourceAgentChip(item.data.source.agentId) : null);
</script>

{#if ctx.compact}
  <NotePreview
    text={item.data.text}
    color={item.data.color}
    {source}
    {controls}
    onOpen={() => {
      ctx.onOpenItem(item.id);
    }}
  />
{:else}
  <StickyNote
    text={item.data.text}
    color={item.data.color}
    {source}
    onOpenSource={() => {
      if (item.data.source) ctx.onFocusAgent(item.data.source.agentId);
    }}
    {controls}
    autoFocus={item.id === ctx.autoFocusId}
    onTextChange={(text: string) => {
      ctx.onNoteText(item.id, text);
    }}
    onTextCommit={() => {
      ctx.onNoteCommit(item.id);
    }}
    onColorChange={(color: NoteColor) => {
      ctx.onNoteColor(item.id, color);
    }}
    onDelete={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
