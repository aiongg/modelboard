<script lang="ts">
  import { STATUS_LABEL, type StatusState } from '../../lib/core/statusState.ts';

  /**
   * The status of a task, chat or sub-agent, the same everywhere: a blue spinner while working,
   * a solid dot when idle, a dashed ring to do, a check when done. Its meaning is in the label.
   */
  interface Props {
    state: StatusState;
  }

  let { state }: Props = $props();

  const label = $derived(STATUS_LABEL[state]);
</script>

<span class="status {state}" role="img" aria-label={label} title={label}>
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    {#if state === 'working'}
      <circle class="track" cx="8" cy="8" r="6" />
      <path d="M8 2a6 6 0 0 1 6 6" />
    {:else if state === 'idle'}
      <circle cx="8" cy="8" r="4" fill="currentColor" stroke="none" />
    {:else if state === 'todo'}
      <circle cx="8" cy="8" r="6" stroke-dasharray="2.6 2.1" />
    {:else}
      <circle cx="8" cy="8" r="6" />
      <path d="m5.5 8.2 1.7 1.7 3.3-3.4" />
    {/if}
  </svg>
</span>

<style>
  .status {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .track {
    opacity: 0.2;
  }

  .working {
    color: var(--color-busy);
  }

  .working svg {
    animation: spin 0.8s linear infinite;
  }

  .idle {
    color: var(--color-ink);
  }

  .done {
    color: var(--color-success);
  }

  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .working svg {
      animation: none;
    }
  }
</style>
