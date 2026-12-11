<script lang="ts">
  import type { AgentStatus } from '@modelboard/shared';
  import StatusDot from '../atoms/StatusDot.svelte';
  import type { StatusTone } from '../types.ts';

  interface Props {
    status: AgentStatus;
  }

  let { status }: Props = $props();

  const VIEW: Record<AgentStatus, { tone: StatusTone; label: string }> = {
    idle: { tone: 'idle', label: 'Idle' },
    queued: { tone: 'busy', label: 'Queued' },
    running: { tone: 'busy', label: 'Running' },
    awaiting_permission: { tone: 'warning', label: 'Needs permission' },
    error: { tone: 'danger', label: 'Error' },
  };

  const view = $derived(VIEW[status]);
</script>

<span class="status" title={view.label}>
  <StatusDot tone={view.tone} />
  <span class="visually-hidden">{view.label}</span>
</span>

<style>
  .status {
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    flex: none;
  }
</style>
