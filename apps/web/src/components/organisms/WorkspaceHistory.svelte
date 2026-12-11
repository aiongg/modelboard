<script lang="ts">
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import History from '@lucide/svelte/icons/history';
  import { focusOnMount } from '../../lib/actions/focus.ts';
  import { baseName, filterByPath } from '../../lib/core/tabs.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import WorkspaceListItem from '../molecules/WorkspaceListItem.svelte';
  import type { WorkspaceView } from '../types.ts';

  interface Props {
    /** Every workspace, most recently opened first. */
    workspaces: readonly WorkspaceView[];
    onSelect: (id: string) => void;
    onOpenFolder: () => void;
  }

  let { workspaces, onSelect, onOpenFolder }: Props = $props();

  let open = $state(false);
  let query = $state('');
  let anchor = $state<HTMLElement>();

  const results = $derived(filterByPath(workspaces, query));

  function close() {
    open = false;
    query = '';
  }

  function select(id: string) {
    close();
    onSelect(id);
  }

  function onSearchKeydown(event: KeyboardEvent) {
    const first = results[0];
    if (event.key === 'Enter' && first) {
      event.preventDefault();
      select(first.id);
    }
  }
</script>

<div class="history">
  <span class="anchor" bind:this={anchor}>
    <IconButton
      icon={History}
      label="Workspace history"
      size="sm"
      active={open}
      aria-expanded={open}
      aria-haspopup="dialog"
      onclick={() => {
        if (open) close();
        else open = true;
      }}
    />
  </span>
  <Popover {open} onClose={close} label="Workspace history" {anchor}>
    <div class="search">
      <TextInput
        type="search"
        placeholder="Search by path"
        aria-label="Search workspaces by path"
        bind:value={query}
        onkeydown={onSearchKeydown}
        {@attach focusOnMount}
      />
    </div>
    <div class="list">
      {#each results as workspace (workspace.id)}
        <WorkspaceListItem
          name={baseName(workspace.path)}
          path={workspace.path}
          open={workspace.open}
          onSelect={() => {
            select(workspace.id);
          }}
        />
      {:else}
        <p class="empty">
          {workspaces.length === 0 ? 'No workspaces yet.' : 'No workspace matches.'}
        </p>
      {/each}
    </div>
    <div class="footer">
      <Button
        onclick={() => {
          close();
          onOpenFolder();
        }}
      >
        <Icon icon={FolderOpen} size={16} />
        Open folder…
      </Button>
    </div>
  </Popover>
</div>

<style>
  .history {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .anchor {
    display: inline-flex;
  }

  .search {
    padding: var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .list {
    flex: 1;
    min-height: 0;
    padding: var(--space-1);
    overflow-y: auto;
  }

  .empty {
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  .footer {
    display: flex;
    padding: var(--space-1);
    border-top: 1px solid var(--color-border);
  }
</style>
