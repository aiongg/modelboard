<script lang="ts">
  import type { Snippet } from 'svelte';
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import HistoryIcon from '@lucide/svelte/icons/history';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Plus from '@lucide/svelte/icons/plus';
  import Settings from '@lucide/svelte/icons/settings';
  import { baseName } from '../../lib/core/tabs.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import ChatListItem from '../molecules/ChatListItem.svelte';
  import NavSection from '../molecules/NavSection.svelte';
  import WorkspaceListItem from '../molecules/WorkspaceListItem.svelte';
  import type { ChatView, WorkspaceChatView, WorkspaceView } from '../types.ts';

  interface Props {
    /** Search text over chats and workspaces. */
    query: string;
    onQuery: (query: string) => void;
    /** Chats of every workspace that need the user (matching the query), most urgent first. */
    needsYou: readonly WorkspaceChatView[];
    /** The other chats with a window, of every workspace (matching the query), newest first. */
    recent: readonly WorkspaceChatView[];
    onSelectChat: (chat: WorkspaceChatView) => void;
    /** Label of the shown workspace, whose closed chats a search covers; null when none. */
    closedWorkspace: string | null;
    /** While searching: the shown workspace's closed chats that match. */
    closed: readonly ChatView[];
    onSelectClosed: (id: string) => void;
    /** Message search for the query is still running. */
    searchingChats: boolean;
    /** While searching: workspaces that match. */
    workspaces: readonly WorkspaceView[];
    onSelectWorkspace: (id: string) => void;
    /** Names the shown workspace and switches it; replaces the title when given. */
    switcher?: Snippet | undefined;
    /** Starts a chat in the shown workspace; absent when none is shown. */
    onNewChat?: (() => void) | undefined;
    onSettings: () => void;
    /** Opens search over earlier chats. */
    onHistory: () => void;
    /** Opens token use and cost over time. */
    onUsage: () => void;
    /** Marks the settings button: something there needs a look. */
    settingsWarning: boolean;
    onLogOut: () => void;
  }

  let {
    query,
    onQuery,
    needsYou,
    recent,
    onSelectChat,
    closedWorkspace,
    closed,
    onSelectClosed,
    searchingChats,
    workspaces,
    onSelectWorkspace,
    switcher,
    onNewChat,
    onSettings,
    onHistory,
    onUsage,
    settingsWarning,
    onLogOut,
  }: Props = $props();

  /** Recent chats shown before "Show all"; a search shows every match. */
  const RECENT_SHOWN = 20;

  const searching = $derived(query.trim() !== '');
  const nothing = $derived(needsYou.length === 0 && recent.length === 0);

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    const chat = needsYou[0] ?? recent[0];
    const other = closed[0];
    const workspace = workspaces[0];
    if (!chat && !other && !workspace) return;
    event.preventDefault();
    if (chat) onSelectChat(chat);
    else if (other) onSelectClosed(other.id);
    else if (workspace) onSelectWorkspace(workspace.id);
  }
</script>

{#snippet chatRow(chat: WorkspaceChatView)}
  <ChatListItem
    large
    title={chat.title}
    elapsed={chat.elapsed}
    snippet={null}
    activity={chat.activity}
    status={chat.status}
    turnStartedAt={chat.turnStartedAt}
    closed={chat.closed}
    workspace={chat.workspace}
    onSelect={() => {
      onSelectChat(chat);
    }}
  />
{/snippet}

<section class="screen" aria-label="Chats">
  <header class="header">
    {#if switcher}
      <div class="title switcher">{@render switcher()}</div>
    {:else}
      <h1 class="title">Chats</h1>
    {/if}
    {#if onNewChat}
      <IconButton
        icon={Plus}
        label={closedWorkspace ? `New chat in ${closedWorkspace}` : 'New chat'}
        title={closedWorkspace ? `New chat in ${closedWorkspace}` : 'New chat'}
        onclick={onNewChat}
      />
    {/if}
    <IconButton icon={HistoryIcon} label="Search earlier chats" onclick={onHistory} />
    <IconButton icon={ChartColumn} label="Usage" onclick={onUsage} />
    <IconButton icon={Settings} label="Settings" dot={settingsWarning} onclick={onSettings} />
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
      <NavSection label="Needs you" items={needsYou} limit={null} row={chatRow} />
    {/if}

    {#if recent.length > 0 || !searching}
      <NavSection
        label="Recent"
        items={recent}
        limit={searching ? null : RECENT_SHOWN}
        row={chatRow}
      >
        {#snippet empty()}
          <p class="empty">
            {nothing ? 'No chats yet.' : 'Nothing else is going on.'}
            {#if onNewChat}Start one with +.{/if}
          </p>
        {/snippet}
      </NavSection>
    {/if}

    {#if searching && closedWorkspace !== null && (closed.length > 0 || searchingChats)}
      <NavSection label="Closed" detail={closedWorkspace} items={closed} limit={null}>
        {#snippet row(chat: ChatView)}
          <ChatListItem
            large
            title={chat.title}
            elapsed={chat.elapsed}
            snippet={chat.snippet}
            activity={chat.activity}
            status={chat.status}
            turnStartedAt={chat.turnStartedAt}
            closed
            onSelect={() => {
              onSelectClosed(chat.id);
            }}
          />
        {/snippet}
        {#snippet empty()}
          <p class="empty">Searching messages…</p>
        {/snippet}
      </NavSection>
    {/if}

    {#if searching && workspaces.length > 0}
      <NavSection label="Workspaces" items={workspaces} limit={null}>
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
      </NavSection>
    {/if}

    {#if !searching}
      <div class="end">
        <Button onclick={onLogOut}>
          <Icon icon={LogOut} size={16} />
          Log out
        </Button>
      </div>
    {/if}
  </div>
</section>

<style>
  .screen {
    --touch-min: 48px;
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
    background: var(--color-surface);
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    min-height: 56px;
    padding: 0 var(--space-2) 0 var(--space-4);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: 1.5rem;
    font-weight: var(--weight-medium);
  }

  .switcher {
    min-width: 0;
    font-size: var(--text-md);
  }

  .search {
    flex: none;
    padding: 0 var(--space-4) var(--space-3);
  }

  .search :global(input) {
    min-height: var(--touch-min);
  }

  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    flex: 1;
    min-height: 0;
    padding: var(--space-2) 0 var(--space-5);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .sections :global(.section h2) {
    padding: 0 var(--space-4);
  }

  .empty {
    margin: 0;
    padding: var(--space-2) var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .end {
    display: flex;
    justify-content: center;
    padding: var(--space-4) var(--space-4) 0;
    color: var(--color-ink-muted);
  }

  .end :global(button) {
    min-height: var(--touch-min);
  }
</style>
