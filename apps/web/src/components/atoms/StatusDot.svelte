<script lang="ts">
  import type { StatusTone } from '../types.ts';

  interface Props {
    tone: StatusTone;
  }

  let { tone }: Props = $props();
</script>

<span class="dot {tone}" aria-hidden="true"></span>

<style>
  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    flex: none;
  }

  .idle {
    background: var(--color-ink-muted);
    opacity: 0.6;
  }

  .ok {
    background: var(--color-success);
  }

  .busy {
    background: var(--color-busy);
    animation: pulse 1.2s var(--ease-out) infinite;
  }

  .warning {
    background: var(--color-warning);
    animation: pulse 1.6s var(--ease-out) infinite;
  }

  .danger {
    background: var(--color-danger);
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .dot {
      animation: none;
    }
  }
</style>
