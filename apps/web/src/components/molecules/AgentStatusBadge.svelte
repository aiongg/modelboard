<script lang="ts">
  import BellRing from '@lucide/svelte/icons/bell-ring';
  import Circle from '@lucide/svelte/icons/circle';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { AgentStatus } from '@modelboard/shared';
  import { activityLabel, turnElapsed, type AgentActivity } from '../../lib/core/agentStatus.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { IconComponent } from '../types.ts';

  interface Props {
    activity: AgentActivity;
    status: AgentStatus;
    /** Start of the current turn, for the time a working agent has spent on it. */
    turnStartedAt: string | null;
    /** Show the label next to the icon; it is always there for screen readers. */
    showLabel: boolean;
  }

  let { activity, status, turnStartedAt, showLabel }: Props = $props();

  const queued = $derived(activity === 'working' && status === 'queued');
  const label = $derived(activityLabel(activity, status));
  const icon = $derived.by((): IconComponent => {
    switch (activity) {
      case 'waiting':
        return BellRing;
      case 'error':
        return TriangleAlert;
      case 'working':
        return queued ? Hourglass : LoaderCircle;
      case 'unread':
        return CircleCheck;
      case 'idle':
        return Circle;
    }
  });

  let now = $state(Date.now());
  const elapsed = $derived(
    activity === 'working' && !queued ? turnElapsed(turnStartedAt, now) : null,
  );

  $effect(() => {
    if (activity !== 'working' || queued) return;
    now = Date.now();
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  });
</script>

<span class="badge {activity}" title={elapsed === null ? label : `${label} for ${elapsed}`}>
  <span class="icon" class:spin={activity === 'working' && !queued}>
    <Icon {icon} size={activity === 'idle' ? 10 : 14} />
  </span>
  <span class={showLabel && activity !== 'idle' ? 'label' : 'visually-hidden'}>{label}</span>
  {#if elapsed !== null}<span class="elapsed">{elapsed}</span>{/if}
</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    min-height: 22px;
    padding: 0 var(--space-1);
    border-radius: var(--radius-pill);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    line-height: 1;
    white-space: nowrap;
  }

  .icon {
    display: inline-grid;
    place-items: center;
  }

  .elapsed {
    font-variant-numeric: tabular-nums;
  }

  .idle {
    color: var(--color-ink-muted);
  }

  .working {
    color: var(--color-busy);
  }

  .unread {
    padding: 0 var(--space-2) 0 var(--space-1);
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .error {
    padding: 0 var(--space-2) 0 var(--space-1);
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  /* The strongest: filled, so it reads before anything else on the board. */
  .waiting {
    padding: 0 var(--space-2) 0 var(--space-1);
    background: var(--color-warning);
    color: var(--color-on-warning);
  }

  .spin {
    animation: spin 1.1s linear infinite;
  }

  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }
</style>
