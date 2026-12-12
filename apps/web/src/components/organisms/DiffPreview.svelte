<script lang="ts">
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import { diffLabel, type DiffData, type DiffFilesResponse } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { tap } from '../../lib/actions/tap.ts';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { Loadable } from '../../lib/core/loadable.ts';
  import type { DiffRange } from '../../lib/ports/diffGateway.ts';
  import type { WindowControls } from '../types.ts';

  interface Props {
    /** The changed files of `data`'s comparison. */
    list: Loadable<DiffFilesResponse>;
    data: DiffData;
    /** Reads the changed files of a comparison (again). */
    onLoad: (range: DiffRange) => void;
    /** From the `BoardWindow` around the diff. */
    controls: WindowControls;
    /** A tap (not a drag): open the diff full screen. */
    onOpen: () => void;
  }

  let { list: changed, data, onLoad, controls, onOpen }: Props = $props();

  let seen = $state(false);

  const list = $derived(changed.data);
  const failed = $derived(changed.error);

  // Reads once the preview is on screen, and again when the comparison changes.
  $effect(() => {
    if (!seen) return;
    const range: DiffRange = { base: data.base, head: data.head };
    untrack(() => {
      onLoad(range);
    });
  });

  const label = $derived(diffLabel(data, list?.ok ? (list.base ?? undefined) : undefined));
  const summary = $derived.by(() => {
    if (failed !== null) return failed;
    if (list === null) return '';
    if (!list.ok) return list.message;
    const count = list.files.length;
    return count === 0 ? 'No changes' : `${String(count)} changed file${count === 1 ? '' : 's'}`;
  });
</script>

<!-- A tap anywhere opens the diff; a drag pans the board. -->
<article
  class="preview"
  class:dragging={controls.dragging}
  aria-label="Diff: {label}"
  {@attach tap(onOpen)}
  {@attach whenVisible(() => (seen = true))}
>
  <div class="content">
    <header class="header">
      <span class="handle"><Icon icon={FileDiff} size={16} /></span>
      <span class="title">{label}</span>
    </header>
    <p class="summary">{summary}</p>
  </div>
  <button type="button" class="open" onclick={onOpen}>Open diff</button>
</article>

<style>
  .preview {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    color: var(--color-ink);
    box-shadow: var(--shadow-window);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .preview.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    zoom: var(--board-preview-zoom);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    background: var(--color-surface-active);
  }

  .title {
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .summary {
    margin: 0;
    padding: var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  /* For keyboard and screen-reader users; pointers tap anywhere on the preview. */
  .open {
    position: absolute;
    bottom: var(--space-2);
    right: var(--space-2);
    opacity: 0;
    pointer-events: none;
  }

  .open:focus-visible {
    opacity: 1;
  }
</style>
