<script lang="ts">
  import { BOARD_LEVELS, LEVEL_LABELS, type BoardLevel } from '../../lib/core/boardLevels.ts';
  import type { KeyLabel } from '../../lib/core/shortcuts.ts';

  interface Props {
    level: BoardLevel;
    onPick: (level: BoardLevel) => void;
    /** Each level's shortcut, if bound. */
    keys: (level: BoardLevel) => KeyLabel | null;
  }

  let { level, onPick, keys }: Props = $props();
</script>

<div class="switch" role="group" aria-label="Board level">
  {#each BOARD_LEVELS as option (option)}
    {@const key = keys(option)}
    <button
      type="button"
      aria-pressed={level === option}
      title={key ? `${LEVEL_LABELS[option]} (${key.text})` : LEVEL_LABELS[option]}
      aria-keyshortcuts={key?.aria}
      onclick={() => {
        onPick(option);
      }}
    >
      {LEVEL_LABELS[option]}
    </button>
  {/each}
</div>

<style>
  .switch {
    display: inline-flex;
    flex: none;
    padding: 2px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
  }

  button {
    min-height: 28px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    white-space: nowrap;
    cursor: pointer;
  }

  button:hover {
    color: var(--color-ink);
  }

  button[aria-pressed='true'] {
    background: var(--color-accent-soft);
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }
</style>
