<script lang="ts">
  import Circle from '@lucide/svelte/icons/circle';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleDashed from '@lucide/svelte/icons/circle-dashed';
  import CircleDot from '@lucide/svelte/icons/circle-dot';
  import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Clock from '@lucide/svelte/icons/clock';
  import Eye from '@lucide/svelte/icons/eye';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import type { TaskStatus } from '@modelboard/shared';
  import { TASK_STATUS_LABEL } from '../../lib/core/taskFeed.ts';
  import type { IconComponent } from '../types.ts';
  import Icon from './Icon.svelte';

  interface Props {
    status: TaskStatus;
    /** A report the owner has not opened yet. */
    unread?: boolean;
    size?: number;
  }

  let { status, unread = false, size = 16 }: Props = $props();

  const ICONS: Record<TaskStatus, IconComponent> = {
    done: CircleCheck,
    dropped: CircleX,
    asks_you: CircleQuestionMark,
    review: Eye,
    stalled: CircleAlert,
    working: CircleDashed,
    queued: Clock,
    waiting: Hourglass,
    reported: CircleDot,
    todo: Circle,
  };

  const label = $derived(
    unread && status === 'reported' ? 'Reported, unread' : TASK_STATUS_LABEL[status],
  );
</script>

<span class="status {status}" class:unread role="img" aria-label={label} title={label}>
  <Icon icon={ICONS[status]} {size} filled={unread && status === 'reported'} />
</span>

<style>
  .status {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .asks_you {
    color: var(--color-warning);
  }

  .review {
    color: var(--color-accent);
  }

  .stalled {
    color: var(--color-danger);
  }

  .working {
    color: var(--color-busy);
  }

  .working :global(svg) {
    animation: spin 2.4s linear infinite;
  }

  .done {
    color: var(--color-success);
  }

  .unread {
    color: var(--color-accent);
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .working :global(svg) {
      animation: none;
    }
  }
</style>
