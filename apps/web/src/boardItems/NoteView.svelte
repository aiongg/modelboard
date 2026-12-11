<script lang="ts">
  import type { NoteItem } from '@modelboard/shared';
  import StickyNote from '../components/organisms/StickyNote.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<NoteItem> = $props();
</script>

<StickyNote
  text={item.data.text}
  color={item.data.color}
  sourceTitle={item.data.source ? ctx.sourceAgentTitle(item.data.source.agentId) : null}
  onSourceClick={() => {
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
  onDelete={() => {
    ctx.onDelete(item.id);
  }}
/>
