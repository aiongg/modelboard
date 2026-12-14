<script lang="ts">
  import type { TaskStatus } from '@modelboard/shared';
  import { HOME_STATE_LABEL, homeState } from '../../lib/core/homeList.ts';

  /** A home row's status as one of three states: working, to do or idle. */
  interface Props {
    status: TaskStatus;
    size?: number;
  }

  let { status, size = 16 }: Props = $props();

  const kind = $derived(homeState(status));
  const label = $derived(HOME_STATE_LABEL[kind]);
</script>

<span class="status {kind}" role="img" aria-label={label} title={label}>
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    {#if kind === 'working'}
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    {:else if kind === 'todo'}
      <circle cx="12" cy="12" r="8" stroke-dasharray="3.2 3.2" />
    {:else}
      <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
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
  }

  .working {
    color: var(--color-busy);
  }

  .working svg {
    animation: spin 2.4s linear infinite;
  }

  .idle {
    color: var(--color-success);
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .working svg {
      animation: none;
    }
  }
</style>
