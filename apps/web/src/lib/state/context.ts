import { createContext } from 'svelte';
import type { DiffGateway } from '../ports/diffGateway.ts';
import type { FileGateway } from '../ports/fileGateway.ts';
import type { Router } from '../routing/router.svelte.ts';
import type { AccountsStore } from './accountsStore.svelte.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import type { AuthStore } from './authStore.svelte.ts';
import type { BoardStores } from './boardStore.svelte.ts';
import type { ChatActivityStore } from './chatActivityStore.svelte.ts';
import type { DevicePrefsStore } from './devicePrefsStore.svelte.ts';
import type { CommandsStore } from './commandsStore.svelte.ts';
import type { GithubStore } from './githubStore.svelte.ts';
import type { HistoryStore } from './historyStore.svelte.ts';
import type { UsageStore } from './usageStore.svelte.ts';
import type { LayoutStore } from './layoutStore.svelte.ts';
import type { HubLinkStore } from './hubLinkStore.svelte.ts';
import type { MachinesStore } from './machinesStore.svelte.ts';
import type { PairingStore } from './pairingStore.svelte.ts';
import type { SettingsStore } from './settingsStore.svelte.ts';
import type { ViewportStore } from './viewportStore.svelte.ts';
import type { WorkspacesStore } from './workspacesStore.svelte.ts';
import type { UploadsStore } from './uploadsStore.svelte.ts';

/**
 * Stores reach components only through context, set once by the composition root (App.svelte)
 * and read only by pages. Lower component levels receive plain props.
 */
export const [getAuthStore, setAuthStore] = createContext<AuthStore>();
export const [getBoardStores, setBoardStores] = createContext<BoardStores>();
export const [getAgentsStore, setAgentsStore] = createContext<AgentsStore>();
export const [getChatActivityStore, setChatActivityStore] = createContext<ChatActivityStore>();
export const [getWorkspacesStore, setWorkspacesStore] = createContext<WorkspacesStore>();
export const [getSettingsStore, setSettingsStore] = createContext<SettingsStore>();
export const [getAccountsStore, setAccountsStore] = createContext<AccountsStore>();
export const [getCommandsStore, setCommandsStore] = createContext<CommandsStore>();
export const [getViewportStore, setViewportStore] = createContext<ViewportStore>();
export const [getLayoutStore, setLayoutStore] = createContext<LayoutStore>();
export const [getMachinesStore, setMachinesStore] = createContext<MachinesStore>();
export const [getPairingStore, setPairingStore] = createContext<PairingStore>();
export const [getHubLinkStore, setHubLinkStore] = createContext<HubLinkStore>();
export const [getDevicePrefsStore, setDevicePrefsStore] = createContext<DevicePrefsStore>();
export const [getGithubStore, setGithubStore] = createContext<GithubStore>();
export const [getRouter, setRouter] = createContext<Router>();
export const [getHistoryStore, setHistoryStore] = createContext<HistoryStore>();
export const [getUsageStore, setUsageStore] = createContext<UsageStore>();
export const [getUploadsStore, setUploadsStore] = createContext<UploadsStore>();
/** Workspace files are read on demand, with no store: file windows hold what they show. */
export const [getFileGateway, setFileGateway] = createContext<FileGateway>();
export const [getDiffGateway, setDiffGateway] = createContext<DiffGateway>();
