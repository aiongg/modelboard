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
  import ChatListItem from '../molecules/ChatListItem.svelte';
  import WorkspaceListItem from '../molecules/WorkspaceListItem.svelte';
  import type { ChatView, WorkspaceView } from '../types.ts';

  interface Props {
    /** Every workspace, most recently opened first. */
    workspaces: readonly WorkspaceView[];
    /** The shown workspace's closed chats matching the chat query, newest activity first. */
    chats: readonly ChatView[];
    /** False when no workspace is shown, so there are no chats to list. */
    chatsAvailable: boolean;
    /** Message search for the chat query is still running. */
    searchingChats: boolean;
    /** The chat search text changed; called with '' when the popover closes. */
    onChatQuery: (query: string) => void;
    onSelectChat: (id: string) => void;
    onSelect: (id: string) => void;
    onOpenFolder: () => void;
  }

  let {
    workspaces,
    chats,
    chatsAvailable,
    searchingChats,
    onChatQuery,
    onSelectChat,
    onSelect,
    onOpenFolder,
  }: Props = $props();

  type View = 'chats' | 'workspaces';

  let open = $state(false);
  let view = $state<View>('chats');
  let query = $state('');
  let anchor = $state<HTMLElement>();

  const workspaceResults = $derived(filterByPath(workspaces, query));

  function setQuery(next: string) {
    query = next;
    if (view === 'chats') onChatQuery(next);
  }

  function showView(next: View) {
    if (next === view) return;
    setQuery('');
    view = next;
  }

  function close() {
    open = false;
    setQuery('');
    view = 'chats';
  }

  function select(id: string) {
    close();
    onSelect(id);
  }

  function selectChat(id: string) {
    close();
    onSelectChat(id);
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    const first = view === 'chats' ? chats[0] : workspaceResults[0];
    if (!first) return;
    event.preventDefault();
    if (view === 'chats') selectChat(first.id);
    else select(first.id);
  }
</script>

<div class="history">
  <span class="anchor" bind:this={anchor}>
    <IconButton
      icon={History}
      label="History"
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
  <Popover {open} onClose={close} label="History" {anchor}>
    <div class="views" role="group" aria-label="Show">
      <button
        type="button"
        class="view"
        aria-pressed={view === 'chats'}
        onclick={() => {
          showView('chats');
        }}
      >
        Chats
      </button>
      <button
        type="button"
        class="view"
        aria-pressed={view === 'workspaces'}
        onclick={() => {
          showView('workspaces');
        }}
      >
        Workspaces
      </button>
    </div>
    <div class="search">
      {#key view}
        <TextInput
          type="search"
          placeholder={view === 'chats' ? 'Search closed chats' : 'Search by path'}
          aria-label={view === 'chats'
            ? 'Search closed chats by title or message'
            : 'Search workspaces by path'}
          bind:value={() => query, setQuery}
          onkeydown={onSearchKeydown}
          {@attach focusOnMount}
        />
      {/key}
    </div>
    <div class="list">
      {#if view === 'chats'}
        {#each chats as chat (chat.id)}
          <ChatListItem
            title={chat.title}
            elapsed={chat.elapsed}
            snippet={chat.snippet}
            onSelect={() => {
              selectChat(chat.id);
            }}
          />
        {:else}
          <p class="empty">
            {#if !chatsAvailable}
              Open a workspace to see its chats.
            {:else if query.trim() === ''}
              No closed chats in this workspace.
            {:else if searchingChats}
              Searching messages…
            {:else}
              No closed chat matches.
            {/if}
          </p>
        {/each}
        {#if chats.length > 0 && searchingChats}
          <p class="note">Searching messages…</p>
        {/if}
      {:else}
        {#each workspaceResults as workspace (workspace.id)}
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
      {/if}
    </div>
    {#if view === 'workspaces'}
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
    {/if}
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

  .views {
    display: flex;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-2) 0;
  }

  .view {
    flex: 1;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .view:hover {
    background: var(--color-surface-hover);
  }

  .view[aria-pressed='true'] {
    background: var(--color-accent-soft);
    color: var(--color-accent);
    font-weight: var(--weight-medium);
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

  .empty,
  .note {
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  .note {
    padding: var(--space-2);
    font-size: var(--text-xs);
  }

  .footer {
    display: flex;
    padding: var(--space-1);
    border-top: 1px solid var(--color-border);
  }
</style>
