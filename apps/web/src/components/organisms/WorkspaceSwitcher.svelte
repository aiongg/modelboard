<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import X from '@lucide/svelte/icons/x';
  import { activityLabel, type AgentActivity } from '../../lib/core/agentStatus.ts';
  import { baseName } from '../../lib/core/tabs.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import WorkspaceListItem from '../molecules/WorkspaceListItem.svelte';
  import type { WorkspaceView } from '../types.ts';

  interface Props {
    /** The workspace shown; null when none is open. */
    current: WorkspaceView | null;
    /** Open workspaces first, then the rest; each by recent use. */
    workspaces: readonly WorkspaceView[];
    onSelect: (id: string) => void;
    /** Closes an open workspace. */
    onClose: (id: string) => void;
    onOpenFolder: () => void;
  }

  let { current, workspaces, onSelect, onClose, onOpenFolder }: Props = $props();

  const URGENCY: readonly AgentActivity[] = ['waiting', 'error', 'unread', 'working'];

  let open = $state(false);
  const opened = $derived(workspaces.filter((w) => w.open));
  const others = $derived(workspaces.filter((w) => !w.open));
  /** The most urgent activity in the workspaces not shown, as a dot on the button. */
  const elsewhere = $derived(
    URGENCY.find((a) => workspaces.some((w) => !w.current && w.activity === a)) ?? 'idle',
  );

  function pick(run: () => void) {
    open = false;
    run();
  }
</script>

{#snippet item(workspace: WorkspaceView)}
  <div class="item">
    <WorkspaceListItem
      name={baseName(workspace.path)}
      path={workspace.path}
      open={false}
      current={workspace.current}
      activity={workspace.activity}
      machine={workspace.machine}
      offline={workspace.offline}
      onSelect={() => {
        pick(() => {
          onSelect(workspace.id);
        });
      }}
    />
    {#if workspace.open}
      <IconButton
        icon={X}
        label="Close {workspace.label}"
        onclick={() => {
          onClose(workspace.id);
        }}
      />
    {/if}
  </div>
{/snippet}

<button
  type="button"
  class="switcher"
  aria-haspopup="dialog"
  onclick={() => {
    open = true;
  }}
>
  <span class="name">{current?.label ?? 'No workspace'}</span>
  <Icon icon={ChevronDown} size={18} />
  {#if elsewhere !== 'idle'}
    <span class="dot {elsewhere}" title="Another workspace: {activityLabel(elsewhere, 'running')}"
    ></span>
  {/if}
</button>

<Dialog
  {open}
  onClose={() => {
    open = false;
  }}
  label="Workspaces"
  placement="sheet"
>
  <div class="sheet">
    <h2 class="heading">Open</h2>
    {#each opened as workspace (workspace.id)}
      {@render item(workspace)}
    {:else}
      <p class="empty">No open workspaces.</p>
    {/each}
    {#if others.length > 0}
      <h2 class="heading">Others</h2>
      {#each others as workspace (workspace.id)}
        {@render item(workspace)}
      {/each}
    {/if}
    <div class="action">
      <Button
        onclick={() => {
          pick(onOpenFolder);
        }}
      >
        <Icon icon={FolderOpen} size={16} />
        Open folder…
      </Button>
    </div>
  </div>
</Dialog>

<style>
  .switcher {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    max-width: 100%;
    min-height: 44px;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    cursor: pointer;
  }

  .switcher:hover {
    background: var(--color-chrome-hover);
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dot {
    flex: none;
    width: 9px;
    height: 9px;
    margin-left: var(--space-1);
    border-radius: 50%;
  }

  .waiting {
    background: var(--color-warning);
  }

  .error {
    background: var(--color-danger);
  }

  .unread {
    background: var(--color-success);
  }

  .working {
    border: 2px solid var(--color-busy);
  }

  .sheet {
    --touch-min: 52px;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3) var(--space-2) var(--space-4);
    overflow-y: auto;
  }

  .heading {
    margin: var(--space-2) 0 0;
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .item {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .item > :global(:first-child) {
    flex: 1;
    min-width: 0;
  }

  .empty {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .action {
    display: flex;
    padding: var(--space-2) var(--space-1) 0;
  }

  .action :global(button) {
    min-height: var(--touch-min);
  }
</style>
