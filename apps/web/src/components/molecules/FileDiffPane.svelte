<script lang="ts">
  import { fileName } from '@modelboard/shared';
  import type { DiffPane } from '../../lib/core/fileViewer.ts';
  import DiffFileBody from './DiffFileBody.svelte';

  interface Props {
    /** The changed file, relative to the workspace folder. */
    path: string;
    view: DiffPane;
    /** The file is gone from the working tree: no Show file. */
    deleted: boolean;
    onShowFile: () => void;
    /** Shows the diff in a diff window of its own; absent: no button. */
    onOpenDiffWindow?: (() => void) | undefined;
  }

  let { path, view, deleted, onShowFile, onOpenDiffWindow }: Props = $props();
</script>

<div class="diff-bar" data-pan-ignore data-drag-ignore>
  <span class="diff-title">Changes in {fileName(path)}</span>
  {#if !deleted}
    <button type="button" onclick={onShowFile}>Show file</button>
  {/if}
  {#if onOpenDiffWindow}
    <button type="button" onclick={onOpenDiffWindow}>Open diff window</button>
  {/if}
</div>
<DiffFileBody {view} />

<style>
  .diff-bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    background: var(--color-surface);
    font-size: var(--text-sm);
  }

  .diff-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .diff-bar button {
    flex: none;
    min-height: max(28px, var(--touch-min, 0px));
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }
</style>
