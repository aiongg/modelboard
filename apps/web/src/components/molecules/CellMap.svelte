<script lang="ts">
  import type { ScreenCell } from '@modelboard/shared';
  import type { AgentActivity } from '../../lib/core/agentStatus.ts';
  import type { MinimapCell } from '../../lib/core/boardLevels.ts';

  interface Props {
    /** Row by row (`minimapRows`). */
    rows: readonly (readonly MinimapCell[])[];
    /** The most urgent agent activity in a cell; idle shows no dot. */
    activity: (cell: ScreenCell) => AgentActivity;
    /** Goes to Work on the cell. */
    onPick: (cell: ScreenCell) => void;
  }

  let { rows, activity, onPick }: Props = $props();

  /** The map keeps within the top bar: cells shrink as rows are added. */
  const MAP_HEIGHT = 30;
  const MAX_CELL_HEIGHT = 10;
  const GAP = 2;
  const cellHeight = $derived(
    Math.max(3, Math.min(MAX_CELL_HEIGHT, (MAP_HEIGHT - GAP * (rows.length - 1)) / rows.length)),
  );
  const columns = $derived(rows[0]?.length ?? 0);

  const describe = (cell: MinimapCell, state: AgentActivity): string => {
    const where = `Screen ${String(cell.cell.col)}, ${String(cell.cell.row)}`;
    const parts = [where];
    if (cell.current) parts.push('current');
    if (!cell.occupied) parts.push('empty');
    if (state !== 'idle') parts.push(state === 'waiting' ? 'needs you' : state);
    return parts.join(', ');
  };
</script>

<div
  class="map"
  role="group"
  aria-label="Screens"
  style:--cell-h="{cellHeight}px"
  style:--cell-w="{cellHeight * 1.6}px"
  style:--gap="{GAP}px"
  style:grid-template-columns="repeat({columns}, var(--cell-w))"
>
  {#each rows as row, r (r)}
    {#each row as cell (`${String(cell.cell.col)},${String(cell.cell.row)}`)}
      {@const state = activity(cell.cell)}
      <button
        type="button"
        class="cell"
        class:occupied={cell.occupied}
        class:current={cell.current}
        aria-label={describe(cell, state)}
        aria-current={cell.current ? 'true' : undefined}
        onclick={() => {
          onPick(cell.cell);
        }}
      >
        {#if state !== 'idle'}<span class="dot {state}"></span>{/if}
      </button>
    {/each}
  {/each}
</div>

<style>
  .map {
    display: grid;
    flex: none;
    gap: var(--gap);
    grid-auto-rows: var(--cell-h);
    align-content: center;
  }

  .cell {
    position: relative;
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px solid var(--color-border);
    border-radius: 2px;
    background: transparent;
    cursor: pointer;
  }

  .cell.occupied {
    background: var(--color-surface-active);
  }

  .cell.current {
    border-color: var(--color-accent);
    box-shadow: 0 0 0 1px var(--color-accent);
  }

  .cell:hover {
    border-color: var(--color-ink-muted);
  }

  .dot {
    width: min(6px, calc(var(--cell-h) - 2px));
    height: min(6px, calc(var(--cell-h) - 2px));
    border-radius: 50%;
  }

  .waiting {
    background: var(--color-warning);
  }

  .error {
    background: var(--color-danger);
  }

  .unread {
    background: var(--color-success);
  }

  .working {
    background: var(--color-busy);
  }
</style>
