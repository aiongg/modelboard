<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { DiffFile } from '@modelboard/shared';
  import { CHANGE_NAMES, changeLetter } from '../../lib/core/changeMarks.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    files: readonly DiffFile[];
    truncated: boolean;
    /** The path whose diff is showing, marked in the list. */
    shown: string | null;
    collapsed: boolean;
    onToggle: () => void;
    /** Shows a changed file's diff. */
    onOpen: (path: string) => void;
  }

  let { files, truncated, shown, collapsed, onToggle, onOpen }: Props = $props();

  const counts = (file: DiffFile): string =>
    file.binary ? 'bin' : `+${String(file.additions ?? '?')} −${String(file.deletions ?? '?')}`;
</script>

<section class="changes" aria-label="Changes">
  <button type="button" class="head" aria-expanded={!collapsed} onclick={onToggle}>
    <span class="chevron" class:open={!collapsed}><Icon icon={ChevronRight} size={14} /></span>
    Changes ({files.length}{truncated ? '+' : ''})
  </button>
  {#if !collapsed}
    <ul class="list" data-scroll-region>
      {#each files as file (file.path)}
        {@const letter = changeLetter(file)}
        <li>
          <button
            type="button"
            class="row"
            class:shown={file.path === shown}
            title={file.oldPath === null ? file.path : `${file.oldPath} → ${file.path}`}
            onclick={() => {
              onOpen(file.path);
            }}
          >
            <span
              class="status status-{letter === '?' ? 'U' : letter}"
              title={CHANGE_NAMES[letter]}
            >
              {letter}
            </span>
            <span class="name">{file.path}</span>
            <span class="counts">{counts(file)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .changes {
    display: flex;
    flex: none;
    flex-direction: column;
    max-height: 40%;
    min-height: 0;
    border-bottom: 1px solid var(--color-border);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    min-height: max(28px, var(--touch-min, 0px));
    padding: 0 var(--space-2) 0 var(--space-1);
    border: 0;
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    text-align: left;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    cursor: pointer;
  }

  .chevron {
    display: inline-grid;
    place-items: center;
    width: 14px;
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .list {
    min-height: 0;
    margin: 0;
    padding: 0 0 var(--space-1);
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    width: 100%;
    min-height: max(26px, var(--touch-min, 0px));
    padding: 0 var(--space-2) 0 var(--space-3);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .row.shown {
    background: var(--color-accent-soft);
  }

  .status {
    flex: none;
    width: 1.5em;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    text-align: center;
  }

  .status-A,
  .status-U {
    color: var(--color-change-added);
  }

  .status-M {
    color: var(--color-change-modified);
  }

  .status-D {
    color: var(--color-change-deleted);
  }

  .status-R {
    color: var(--color-change-renamed);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    direction: rtl;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .counts {
    flex: none;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
