<script lang="ts">
  import type { SyncStatus } from '../../lib/sync/saveQueue.ts';
  import Panel from '../atoms/Panel.svelte';
  import StatusDot from '../atoms/StatusDot.svelte';
  import type { StatusTone } from '../types.ts';

  interface Props {
    status: SyncStatus;
  }

  let { status }: Props = $props();

  const view = $derived.by((): { tone: StatusTone; text: string } => {
    switch (status.state) {
      case 'idle':
        return { tone: 'ok', text: 'Saved' };
      case 'saving':
        return { tone: 'busy', text: 'Saving…' };
      case 'retrying':
        return { tone: 'warning', text: 'Offline, retrying…' };
      case 'error':
        return { tone: 'danger', text: 'Not saved' };
    }
  });
</script>

<Panel role="status" title={status.lastError ?? undefined}>
  <span class="sync">
    <StatusDot tone={view.tone} />
    {view.text}
  </span>
</Panel>

<style>
  .sync {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    white-space: nowrap;
  }
</style>
