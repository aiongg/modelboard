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
  import ProjectListItem from '../molecules/ProjectListItem.svelte';
  import type { ChatView, ProjectChatView, ProjectView } from '../types.ts';

  interface Props {
    /** Search text over chats and projects. */
    query: string;
    onQuery: (query: string) => void;
    /** Chats of every project that need the user (matching the query), most urgent first. */
    needsYou: readonly ProjectChatView[];
    /** The other chats with a window, of every project (matching the query), newest first. */
    recent: readonly ProjectChatView[];
    onSelectChat: (chat: ProjectChatView) => void;
    /** Label of the shown project, whose closed chats a search covers; null when none. */
    closedProject: string | null;
    /** While searching: the shown project's closed chats that match. */
    closed: readonly ChatView[];
    onSelectClosed: (id: string) => void;
    /** Message search for the query is still running. */
    searchingChats: boolean;
    /** While searching: projects that match. */
    projects: readonly ProjectView[];
    onSelectProject: (id: string) => void;
    /** Names the shown project and switches it; replaces the title when given. */
    switcher?: Snippet | undefined;
    /** Starts a chat in the shown project; absent when none is shown. */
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
    closedProject,
    closed,
    onSelectClosed,
    searchingChats,
    projects,
    onSelectProject,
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
    const project = projects[0];
    if (!chat && !other && !project) return;
    event.preventDefault();
    if (chat) onSelectChat(chat);
    else if (other) onSelectClosed(other.id);
    else if (project) onSelectProject(project.id);
  }
</script>

{#snippet chatRow(chat: ProjectChatView)}
  <ChatListItem
    large
    title={chat.title}
    elapsed={chat.elapsed}
    snippet={null}
    activity={chat.activity}
    status={chat.status}
    turnStartedAt={chat.turnStartedAt}
    closed={chat.closed}
    project={chat.project}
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
        label={closedProject ? `New chat in ${closedProject}` : 'New chat'}
        title={closedProject ? `New chat in ${closedProject}` : 'New chat'}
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

    {#if searching && closedProject !== null && (closed.length > 0 || searchingChats)}
      <NavSection label="Closed" detail={closedProject} items={closed} limit={null}>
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

    {#if searching && projects.length > 0}
      <NavSection label="Projects" items={projects} limit={null}>
        {#snippet row(project: ProjectView)}
          <ProjectListItem
            name={baseName(project.path)}
            path={project.path}
            open={project.open}
            current={project.current}
            activity={project.activity}
            machine={project.machine}
            offline={project.offline}
            onSelect={() => {
              onSelectProject(project.id);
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
