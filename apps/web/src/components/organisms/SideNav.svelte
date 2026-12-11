<script lang="ts">
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Pin from '@lucide/svelte/icons/pin';
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import { baseName } from '../../lib/core/tabs.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import ChatListItem from '../molecules/ChatListItem.svelte';
  import NavSection from '../molecules/NavSection.svelte';
  import WorkspaceListItem from '../molecules/WorkspaceListItem.svelte';
  import type { ChatView, NeedsYouView, WorkspaceView } from '../types.ts';

  interface Props {
    /** A column beside the page; otherwise a drawer over it. */
    pinned: boolean;
    /** The drawer is open; unused while pinned. */
    open: boolean;
    onClose: () => void;
    /** Pins or unpins the navigation; without it there is no pin button. */
    onPinnedChange?: ((pinned: boolean) => void) | undefined;
    /** Small screen: rows get finger-sized. */
    compact: boolean;
    /** Search text over chats and workspaces. */
    query: string;
    onQuery: (query: string) => void;
    /** Chats of every workspace that need the user (matching the query), most urgent first. */
    needsYou: readonly NeedsYouView[];
    onSelectNeedsYou: (chat: NeedsYouView) => void;
    /** Label of the workspace whose chats are listed; null when none is shown. */
    chatsWorkspace: string | null;
    /** The shown workspace's chats matching the query, newest activity first. */
    chats: readonly ChatView[];
    /** Message search for the query is still running. */
    searchingChats: boolean;
    /** Workspaces matching the query: open ones first, then by recent use. */
    workspaces: readonly WorkspaceView[];
    onSelectChat: (id: string) => void;
    onSelectWorkspace: (id: string) => void;
    onOpenFolder: () => void;
    /** Pinned to the bottom (settings, log out). */
    footer?: Snippet;
  }

  let {
    pinned,
    open,
    onClose,
    onPinnedChange,
    compact,
    query,
    onQuery,
    needsYou,
    onSelectNeedsYou,
    chatsWorkspace,
    chats,
    searchingChats,
    workspaces,
    onSelectChat,
    onSelectWorkspace,
    onOpenFolder,
    footer,
  }: Props = $props();

  /** Rows a section shows before "Show all"; a search shows every match. */
  const NEEDS_YOU_SHOWN = 5;
  const CHATS_SHOWN = 5;
  const WORKSPACES_SHOWN = 5;

  const searching = $derived(query.trim() !== '');

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    const chat = chats[0];
    const workspace = workspaces[0];
    if (!chat && !workspace) return;
    event.preventDefault();
    if (chat) onSelectChat(chat.id);
    else if (workspace) onSelectWorkspace(workspace.id);
  }
</script>

{#snippet content()}
  <header class="header">
    <span class="brand">Modelboard</span>
    {#if onPinnedChange}
      <IconButton
        icon={Pin}
        filled={pinned}
        label={pinned ? 'Unpin menu' : 'Pin menu'}
        size="sm"
        active={pinned}
        aria-pressed={pinned}
        onclick={() => {
          onPinnedChange(!pinned);
        }}
      />
    {/if}
    {#if !pinned}
      <IconButton icon={X} label="Close menu" size={compact ? 'md' : 'sm'} onclick={onClose} />
    {/if}
  </header>
  <div class="search">
    <TextInput
      type="search"
      placeholder="Search chats and folders"
      aria-label="Search chats by title or message, and folders by path"
      bind:value={() => query, onQuery}
      onkeydown={onSearchKeydown}
    />
  </div>
  <div class="sections">
    {#if needsYou.length > 0}
      <NavSection label="Needs you" items={needsYou} limit={searching ? null : NEEDS_YOU_SHOWN}>
        {#snippet row(chat: NeedsYouView)}
          <ChatListItem
            title={chat.title}
            elapsed={chat.elapsed}
            snippet={null}
            activity={chat.activity}
            status={chat.status}
            turnStartedAt={chat.turnStartedAt}
            closed={chat.closed}
            workspace={chat.workspace}
            showStatus
            onSelect={() => {
              onSelectNeedsYou(chat);
            }}
          />
        {/snippet}
      </NavSection>
    {/if}

    <NavSection
      label="Chats"
      detail={chatsWorkspace ?? undefined}
      items={chats}
      limit={searching ? null : CHATS_SHOWN}
    >
      {#snippet row(chat: ChatView)}
        <ChatListItem
          title={chat.title}
          elapsed={chat.elapsed}
          snippet={chat.snippet}
          activity={chat.activity}
          status={chat.status}
          turnStartedAt={chat.turnStartedAt}
          closed={chat.closed}
          onSelect={() => {
            onSelectChat(chat.id);
          }}
        />
      {/snippet}
      {#snippet empty()}
        <p class="empty">
          {#if chatsWorkspace === null}
            Open a workspace to see its chats.
          {:else if !searching}
            No open chats in this workspace.
          {:else if searchingChats}
            Searching messages…
          {:else}
            No chat matches.
          {/if}
        </p>
      {/snippet}
      {#snippet footer()}
        {#if chats.length > 0 && searchingChats}
          <p class="note">Searching messages…</p>
        {/if}
      {/snippet}
    </NavSection>

    <NavSection label="Workspaces" items={workspaces} limit={searching ? null : WORKSPACES_SHOWN}>
      {#snippet row(workspace: WorkspaceView)}
        <WorkspaceListItem
          name={baseName(workspace.path)}
          path={workspace.path}
          open={workspace.open}
          current={workspace.current}
          activity={workspace.activity}
          machine={workspace.machine}
          offline={workspace.offline}
          onSelect={() => {
            onSelectWorkspace(workspace.id);
          }}
        />
      {/snippet}
      {#snippet empty()}
        <p class="empty">{searching ? 'No folder matches.' : 'No workspaces yet.'}</p>
      {/snippet}
      {#snippet footer()}
        <div class="action">
          <Button onclick={onOpenFolder}>
            <Icon icon={FolderOpen} size={16} />
            Open folder…
          </Button>
        </div>
      {/snippet}
    </NavSection>
  </div>
  {#if footer}<footer class="footer">{@render footer()}</footer>{/if}
{/snippet}

{#if pinned}
  <nav class="nav pinned" class:compact aria-label="Menu">{@render content()}</nav>
{:else}
  <Dialog {open} {onClose} label="Menu" placement="left">
    <div class="nav" class:compact>{@render content()}</div>
  </Dialog>
{/if}

<style>
  .nav {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .compact {
    --touch-min: 48px;
  }

  .pinned {
    flex: none;
    width: var(--nav-width);
    height: 100%;
    padding-top: var(--safe-top);
    padding-left: var(--safe-left);
    border-right: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    height: var(--topbar-height);
    padding: 0 var(--space-2) 0 var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .brand {
    flex: 1;
    font-weight: var(--weight-medium);
  }

  .search {
    flex: none;
    padding: var(--space-3) var(--space-3) var(--space-2);
  }

  .compact .search :global(input) {
    min-height: var(--touch-min);
  }

  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    flex: 1;
    min-height: 0;
    padding: var(--space-2) var(--space-2) var(--space-4);
    overflow-y: auto;
  }

  .empty,
  .note {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .note {
    font-size: var(--text-xs);
  }

  .action {
    display: flex;
    padding: 0 var(--space-1);
  }

  .compact .action :global(button) {
    min-height: var(--touch-min);
  }

  .footer {
    display: flex;
    flex: none;
    justify-content: space-between;
    padding: var(--space-2) var(--space-2) calc(var(--space-2) + var(--safe-bottom));
    border-top: 1px solid var(--color-border);
  }

  .compact .footer :global(button) {
    min-height: var(--touch-min);
  }
</style>
