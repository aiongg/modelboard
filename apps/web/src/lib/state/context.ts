import { createContext } from 'svelte';
import type { Router } from '../routing/router.svelte.ts';
import type { AccountsStore } from './accountsStore.svelte.ts';
import type { ActiveAgentsStore } from './activeAgentsStore.svelte.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import type { AuthStore } from './authStore.svelte.ts';
import type { BoardStores } from './boardStore.svelte.ts';
import type { ChatActivityStore } from './chatActivityStore.svelte.ts';
import type { QuoteTargetStore } from './quoteTargetStore.svelte.ts';
import type { DevicePrefsStore } from './devicePrefsStore.svelte.ts';
import type { DiffStores } from './diffStore.svelte.ts';
import type { FilesStores } from './filesStore.svelte.ts';
import type { FoldersStore } from './foldersStore.svelte.ts';
import type { CommandsStore } from './commandsStore.svelte.ts';
import type { GithubStore } from './githubStore.svelte.ts';
import type { HistoryStore } from './historyStore.svelte.ts';
import type { SearchStore } from './searchStore.svelte.ts';
import type { UsageStore } from './usageStore.svelte.ts';
import type { LayoutStore } from './layoutStore.svelte.ts';
import type { McpStore } from './mcpStore.svelte.ts';
import type { PushStore } from './pushStore.svelte.ts';
import type { HubLinkStore } from './hubLinkStore.svelte.ts';
import type { MachinesStore } from './machinesStore.svelte.ts';
import type { PairingStore } from './pairingStore.svelte.ts';
import type { SettingsStore } from './settingsStore.svelte.ts';
import type { ProjectsStore } from './projectsStore.svelte.ts';
import type { UploadsStore } from './uploadsStore.svelte.ts';
import type { AsksStore } from './asksStore.svelte.ts';
import type { BoardSlotsStore } from './boardSlotsStore.svelte.ts';
import type { ProjectFoldersStore } from './projectFoldersStore.svelte.ts';
import type { TasksStore } from './tasksStore.svelte.ts';
import type { TextDrafts } from './textDrafts.svelte.ts';

/**
 * Stores reach components only through context, set once by the composition root (App.svelte)
 * and read only by pages. Lower component levels receive plain props.
 */
export const [getAuthStore, setAuthStore] = createContext<AuthStore>();
export const [getBoardStores, setBoardStores] = createContext<BoardStores>();
export const [getAgentsStore, setAgentsStore] = createContext<AgentsStore>();
export const [getActiveAgentsStore, setActiveAgentsStore] = createContext<ActiveAgentsStore>();
export const [getChatActivityStore, setChatActivityStore] = createContext<ChatActivityStore>();
export const [getQuoteTargetStore, setQuoteTargetStore] = createContext<QuoteTargetStore>();
export const [getProjectsStore, setProjectsStore] = createContext<ProjectsStore>();
export const [getSettingsStore, setSettingsStore] = createContext<SettingsStore>();
export const [getAccountsStore, setAccountsStore] = createContext<AccountsStore>();
export const [getCommandsStore, setCommandsStore] = createContext<CommandsStore>();
export const [getLayoutStore, setLayoutStore] = createContext<LayoutStore>();
export const [getMachinesStore, setMachinesStore] = createContext<MachinesStore>();
export const [getPairingStore, setPairingStore] = createContext<PairingStore>();
export const [getHubLinkStore, setHubLinkStore] = createContext<HubLinkStore>();
export const [getMcpStore, setMcpStore] = createContext<McpStore>();
export const [getPushStore, setPushStore] = createContext<PushStore>();
export const [getDevicePrefsStore, setDevicePrefsStore] = createContext<DevicePrefsStore>();
export const [getGithubStore, setGithubStore] = createContext<GithubStore>();
export const [getRouter, setRouter] = createContext<Router>();
export const [getHistoryStore, setHistoryStore] = createContext<HistoryStore>();
export const [getSearchStore, setSearchStore] = createContext<SearchStore>();
export const [getUsageStore, setUsageStore] = createContext<UsageStore>();
export const [getUploadsStore, setUploadsStore] = createContext<UploadsStore>();
export const [getFilesStores, setFilesStores] = createContext<FilesStores>();
export const [getDiffStores, setDiffStores] = createContext<DiffStores>();
export const [getFoldersStore, setFoldersStore] = createContext<FoldersStore>();
export const [getTasksStore, setTasksStore] = createContext<TasksStore>();
export const [getAsksStore, setAsksStore] = createContext<AsksStore>();
export const [getTextDrafts, setTextDrafts] = createContext<TextDrafts>();
export const [getBoardSlotsStore, setBoardSlotsStore] = createContext<BoardSlotsStore>();
export const [getProjectFoldersStore, setProjectFoldersStore] =
  createContext<ProjectFoldersStore>();
