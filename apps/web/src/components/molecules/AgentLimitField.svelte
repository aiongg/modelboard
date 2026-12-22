<script lang="ts">
  import { MAX_RUNNING_AGENTS_MAX, MaxRunningAgents } from '@modelboard/shared';

  interface Props {
    id: string;
    /** Whose limit it is, for screen readers: several of these fields share a page. */
    computer: string;
    /** The limit in effect; null while it is not known. */
    value: number | null;
    /** Null: back to the default. */
    onChange: (limit: number | null) => void;
  }

  let { id, computer, value, onChange }: Props = $props();

  /** What the field holds; null when it is empty or not a number. */
  let draft = $state<number | null>(null);
  let editing = false;
  let input = $state<HTMLInputElement>();
  $effect.pre(() => {
    const current = value;
    if (!editing) draft = current;
  });

  /** Saves a limit in range, or an emptied field as the default; anything else is put back. */
  function commit() {
    if (!editing) return;
    editing = false;
    const next = draft ?? null;
    const valid =
      next === null ? input?.validity.badInput !== true : MaxRunningAgents.safeParse(next).success;
    if (valid && next !== value) onChange(next);
    // An emptied field shows the default, also when that is the value it had.
    if (!valid || next === null) {
      draft = value;
      if (input) input.value = value === null ? '' : String(value);
    }
  }

  // Leaving the section saves what was typed.
  $effect(() => () => {
    commit();
  });
</script>

<div class="field">
  <label class="label" for={id}>Simultaneous agents</label>
  <input
    {id}
    bind:this={input}
    class="number"
    type="number"
    inputmode="numeric"
    min="1"
    max={MAX_RUNNING_AGENTS_MAX}
    step="1"
    aria-label={`Simultaneous agents on ${computer}`}
    bind:value={draft}
    oninput={() => {
      editing = true;
    }}
    onblur={commit}
    onkeydown={(event) => {
      if (event.key === 'Enter') event.currentTarget.blur();
    }}
  />
</div>

<style>
  .field {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-3);
    padding: var(--space-1) 0;
  }

  .label {
    font-size: var(--text-sm);
  }

  .number {
    width: 5rem;
    min-height: var(--touch-min);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    /* 16px keeps iOS from zooming in on focus. */
    font-size: max(16px, var(--text-sm));
  }
</style>
