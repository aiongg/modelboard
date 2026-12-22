<script lang="ts">
  import Circle from '@lucide/svelte/icons/circle';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { STATUS_LABEL, type StatusState } from '../../lib/core/statusState.ts';
  import Icon from './Icon.svelte';

  /**
   * The status of a task, chat or sub-agent, the same everywhere: an orange alert
   * while a prompt waits on the owner, a spinning blue arc while
   * working, a solid dot when idle, an open ring to do, a check when done. Its meaning is in the
   * label.
   */
  interface Props {
    state: StatusState;
    /** Says more than the state's own label, e.g. what a working agent waits for. */
    label?: string;
  }

  let { state, label: given }: Props = $props();

  const SIZE = 14;
  const label = $derived(given ?? STATUS_LABEL[state]);
</script>

<span class="status {state}" role="img" aria-label={label} title={label}>
  {#if state === 'asks'}
    <Icon icon={CircleAlert} size={SIZE} />
  {:else if state === 'working'}
    <Icon icon={LoaderCircle} size={SIZE} />
  {:else if state === 'idle'}
    <svg width={SIZE} height={SIZE} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="5.5" fill="currentColor" />
    </svg>
  {:else if state === 'todo'}
    <Icon icon={Circle} size={SIZE} />
  {:else}
    <Icon icon={CircleCheck} size={SIZE} />
  {/if}
</span>

<style>
  .status {
    display: inline-grid;
    flex: none;
    place-items: center;
    color: var(--color-ink-muted);
  }

  /* A block glyph keeps the box square, so the spinner turns about its centre. */
  .status :global(svg) {
    display: block;
  }

  .asks {
    color: var(--color-warning);
  }

  .working {
    color: var(--color-busy);
    animation: spin 1.1s linear infinite;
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
    .working {
      animation: none;
    }
  }
</style>
