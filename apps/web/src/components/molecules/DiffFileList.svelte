<script lang="ts">
  import type { DiffFile } from '@modelboard/shared';

  interface Props {
    files: readonly DiffFile[];
    /** The path whose diff is showing, marked in the list. */
    shown?: string | null;
    onOpen: (path: string) => void;
  }

  let { files, shown = null, onOpen }: Props = $props();

  const counts = (file: DiffFile): string =>
    file.binary ? 'binary' : `+${String(file.additions ?? '?')} −${String(file.deletions ?? '?')}`;

  const STATUS_NAMES = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed' } as const;
</script>

<ul class="files">
  {#each files as file (file.path)}
    <li>
      <button
        type="button"
        class="row"
        class:shown={file.path === shown}
        aria-current={file.path === shown ? 'true' : undefined}
        onclick={() => {
          onOpen(file.path);
        }}
      >
        <span class="status status-{file.status}" title={STATUS_NAMES[file.status]}>
          {file.status}
        </span>
        <span class="name">
          {file.oldPath === null ? file.path : `${file.oldPath} → ${file.path}`}
        </span>
        <span class="counts">{counts(file)}</span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .files {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-bottom: 1px solid var(--color-border);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:hover,
  .row.shown {
    background: var(--color-surface-hover);
  }

  .status {
    flex: none;
    width: 1.5em;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    text-align: center;
  }

  .status-A {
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
