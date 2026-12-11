<script lang="ts">
  import Spinner from '../atoms/Spinner.svelte';

  interface Props {
    text: string;
    /** Shows a spinner: the agent is working, not waiting on someone. */
    busy?: boolean;
  }

  let { text, busy = true }: Props = $props();
</script>

<div class="live" role="status">
  {#if busy}<Spinner size={12} label={text} />{:else}<span class="dot" aria-hidden="true"
    ></span>{/if}
  <span class="text" class:shimmer={busy}>{text}</span>
</div>

<style>
  .live {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background: var(--color-warning);
  }

  .shimmer {
    animation: fade 1.6s ease-in-out infinite;
  }

  @keyframes fade {
    50% {
      opacity: 0.5;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .shimmer {
      animation: none;
    }
  }
</style>
