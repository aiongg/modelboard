<script lang="ts">
  import type { AgentActivity } from '../../lib/core/agentStatus.ts';

  interface Props {
    activity: AgentActivity;
  }

  let { activity }: Props = $props();
</script>

<!--
  A ring just outside an agent's board window, so its state reads from across the board. Each
  state differs in shape as well as colour: working has an accent travelling round (dotted when
  motion is reduced), waiting is thick with a glow, unread is a plain line, failed is dashed.
  The ring keeps at least 3 screen pixels however far the board is zoomed out.
-->
{#if activity !== 'idle'}
  <span class="outline {activity}" aria-hidden="true"></span>
{/if}

<style>
  /* Board size, whatever scale the window lays out its UI at. */
  .outline {
    --ring: calc(max(3px, calc(3px / var(--zoom, 1))) / var(--ui-scale, 1));
    position: absolute;
    inset: calc(-1 * var(--ring));
    border: var(--ring) solid var(--ring-color);
    border-radius: calc(var(--radius-window) + var(--ring));
    pointer-events: none;
  }

  .working {
    --ring-color: var(--color-busy-soft);
  }

  .working::before {
    content: '';
    position: absolute;
    inset: calc(-1 * var(--ring));
    padding: var(--ring);
    border-radius: inherit;
    background: conic-gradient(
      from var(--activity-angle),
      transparent 0turn 0.55turn,
      var(--color-busy) 0.9turn,
      transparent 1turn
    );
    -webkit-mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    mask-composite: exclude;
    animation: orbit 2.2s linear infinite;
  }

  .waiting {
    --ring-color: var(--color-warning);
    inset: calc(-2 * var(--ring));
    border-width: calc(2 * var(--ring));
    border-radius: calc(var(--radius-window) + 2 * var(--ring));
    box-shadow: 0 0 calc(4 * var(--ring)) var(--color-warning);
    animation: glow 1.8s var(--ease-out) infinite;
  }

  .unread {
    --ring-color: var(--color-success);
  }

  .error {
    --ring-color: var(--color-danger);
    border-style: dashed;
  }

  @keyframes orbit {
    to {
      --activity-angle: 1turn;
    }
  }

  @keyframes glow {
    50% {
      box-shadow: 0 0 calc(1.5 * var(--ring)) var(--color-warning);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .working {
      --ring-color: var(--color-busy);
      border-style: dotted;
    }

    .working::before {
      display: none;
    }

    .waiting {
      animation: none;
    }
  }
</style>
