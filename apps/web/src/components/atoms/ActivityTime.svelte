<script lang="ts">
  import { formatActivity } from '../../lib/core/activityTime.ts';

  /** How long ago something last happened ("5m"), refreshed every 30 seconds. */
  interface Props {
    /** ISO time of the last activity. */
    at: string;
  }

  let { at }: Props = $props();

  let now = $state(Date.now());

  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  });

  const text = $derived(formatActivity(at, now));
</script>

{#if text !== ''}<span class="time">{text}</span>{/if}

<style>
  .time {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
