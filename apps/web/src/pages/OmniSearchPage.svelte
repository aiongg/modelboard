<script lang="ts">
  import { chatActivityAt, type AgentId, type Project } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import OmniSearch from '../components/organisms/OmniSearch.svelte';
  import { releaseFocus } from '../lib/actions/keyboard.ts';
  import { itemLabel } from '../lib/core/itemChips.ts';
  import {
    folderCandidates,
    folderSources,
    parseOmniQuery,
    typedFolder,
    type OmniAction,
    type OmniCandidate,
    type OmniTarget,
  } from '../lib/core/omniSearch.ts';
  import { baseName } from '../lib/core/tabs.ts';
  import { projectPath, type SettingsSection } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getFilesStores,
    getFoldersStore,
    getLayoutStore,
    getMachinesStore,
    getRouter,
    getProjectsStore,
  } from '../lib/state/context.ts';
  import type { BoardCommands } from './boardCommands.ts';
  import { SETTINGS_SECTION_VIEWS } from './settingsSections.ts';
  import { projectMachine } from './projectMachine.ts';

  interface Props {
    open: boolean;
    initialQuery: string;
    /** The shown board's commands; null when no project is shown. */
    commands: BoardCommands | null;
    onClose: () => void;
    onReopenChat: (agentId: AgentId) => void;
    onOpenFolder: () => void;
    /** Opens the settings screen at a section, or at the list of them. */
    onSettings: (section: SettingsSection | null) => void;
    /** Opens history search for the text of earlier chats. */
    onHistory: (query: string) => void;
    /** Opens the Usage screen. */
    onUsage: () => void;
  }

  let {
    open,
    initialQuery,
    commands,
    onClose,
    onReopenChat,
    onOpenFolder,
    onSettings,
    onHistory,
    onUsage,
  }: Props = $props();

  const projects = getProjectsStore();
  const machines = getMachinesStore();
  const boards = getBoardStores();
  const agents = getAgentsStore();
  const filesStores = getFilesStores();
  const folderStore = getFoldersStore();
  const router = getRouter();
  const layout = getLayoutStore();

  /** `large`: only large screens have it. */
  const ACTIONS: readonly {
    action: OmniAction;
    title: string;
    board: boolean;
    large?: boolean;
  }[] = [
    { action: 'newAgent', title: 'New agent', board: true },
    { action: 'newNote', title: 'New note', board: true },
    { action: 'newFile', title: 'New file window', board: true },
    { action: 'newDiff', title: 'New diff window', board: true },
    { action: 'zoomToWindow', title: 'Zoom to the active window', board: true, large: true },
    { action: 'tidy', title: 'Tidy windows', board: true },
    { action: 'reflow', title: 'Arrange windows by agent', board: true },
    { action: 'openFolder', title: 'Open folder', board: false },
  ];

  let query = $state('');
  /** The project whose file paths were read since the box opened; they are read once per open. */
  let filesReadFor = $state<string | null>(null);

  const projectId = $derived(projects.activeId);
  const fileStore = $derived(projectId === null ? null : filesStores.get(projectId));
  const parsed = $derived(parseOmniQuery(query));
  // Files and folders only show for a query, so an open box with no text asks for nothing.
  const searching = $derived(open && (parsed.text !== '' || parsed.scope === 'files'));
  const searchingFolders = $derived(
    open && parsed.text !== '' && (parsed.scope === 'all' || parsed.scope === 'projects'),
  );
  const sources = $derived(
    searchingFolders
      ? folderSources(
          // Folders are listed and opened on this instance.
          projects.recent.filter((w) => projects.machineOf(w.id) === null).map((w) => w.path),
          projects.homeDir,
          parsed,
        )
      : [],
  );

  $effect(() => {
    if (open) return;
    query = '';
    filesReadFor = null;
    folderStore.endSearch();
  });

  $effect(() => {
    const store = fileStore;
    if (!searching || store === null || untrack(() => filesReadFor === store.projectId)) return;
    filesReadFor = store.projectId;
    store.loadAllFiles(0);
  });

  // Each folder is listed once while the box is open.
  $effect(() => {
    const wanted = sources;
    untrack(() => {
      folderStore.listOnce(wanted);
    });
  });

  const recentAt = (timestamp: string): number => Date.parse(timestamp);

  /** The project's path, after the name of the machine it lives on. */
  const machineDetail = (w: Project): string => {
    const { machine } = projectMachine(projects, machines, w);
    return machine === null ? projects.pathOf(w) : `${machine}: ${projects.pathOf(w)}`;
  };

  const candidates = $derived.by((): OmniCandidate[] => {
    if (!open) return [];
    const list: OmniCandidate[] = [];
    for (const w of projects.recent) {
      list.push({
        key: `project:${w.id}`,
        target: { kind: 'project', projectId: w.id },
        title: baseName(w.path),
        detail: machineDetail(w),
        current: w.id === projectId,
        recentAt: recentAt(w.lastOpenedAt),
      });
    }

    const board = projectId === null ? null : boards.get(projectId);
    if (board) {
      for (const item of board.items.values()) {
        const label = itemLabel(item, (id) => agents.get(id)?.title ?? null);
        const agent = item.kind === 'agent' ? agents.get(item.data.agentId) : undefined;
        list.push({
          key: `window:${item.id}`,
          target: { kind: 'window', itemId: item.id, itemKind: item.kind },
          title: label.title,
          detail: item.kind === 'file' && item.data.path !== '' ? item.data.path : null,
          current: true,
          recentAt: agent ? recentAt(chatActivityAt(agent)) : null,
        });
      }
      for (const { agent, closed } of board.chats) {
        if (!closed) continue;
        list.push({
          key: `chat:${agent.id}`,
          target: { kind: 'chat', agentId: agent.id },
          title: agent.title,
          detail: null,
          current: true,
          recentAt: recentAt(chatActivityAt(agent)),
        });
      }
    }

    for (const { action, title, board: needsBoard, large } of ACTIONS) {
      if ((needsBoard && commands === null) || (large && layout.compact)) continue;
      list.push({
        key: `action:${action}`,
        target: { kind: 'action', action },
        title,
        detail: null,
        current: false,
        recentAt: null,
      });
    }

    for (const { id, label } of [{ id: null, label: '' }, ...SETTINGS_SECTION_VIEWS]) {
      list.push({
        key: `settings:${id ?? ''}`,
        target: { kind: 'settings', section: id },
        title: label === '' ? 'Settings' : `Settings: ${label}`,
        detail: null,
        current: false,
        recentAt: null,
      });
    }

    list.push({
      key: 'usage',
      target: { kind: 'usage' },
      title: 'Usage',
      detail: 'Tokens and cost over time',
      current: false,
      recentAt: null,
    });

    if (fileStore !== null && filesReadFor === fileStore.projectId) {
      for (const path of fileStore.allFiles.data?.paths ?? []) {
        list.push({
          key: `file:${path}`,
          target: { kind: 'file', path },
          title: path,
          detail: null,
          current: true,
          recentAt: null,
        });
      }
    }

    const typed = typedFolder(parsed, projects.homeDir);
    const folders: { name: string; path: string }[] = [];
    for (const [path, listing] of folderStore.listed) {
      if (listing === null || listing === 'loading') continue;
      if (path === typed) folders.push({ name: baseName(listing.path), path: listing.path });
      folders.push(...listing.entries);
    }
    const known = new Set(
      [...projects.all.values()]
        .filter((w) => projects.machineOf(w.id) === null)
        .map((w) => w.path),
    );
    list.push(...folderCandidates(folders, known, (path) => projects.displayPath(path)));
    return list;
  });

  const loading = $derived(
    fileStore?.allFiles.loading === true ||
      [...folderStore.listed.values()].some((listing) => listing === 'loading'),
  );

  function runAction(action: OmniAction) {
    switch (action) {
      case 'newAgent':
        commands?.newAgent();
        return;
      case 'newNote':
        commands?.newNote();
        return;
      case 'newFile':
        commands?.newFile();
        return;
      case 'newDiff':
        commands?.newDiff();
        return;
      case 'zoomToWindow':
        commands?.zoomToWindow();
        return;
      case 'tidy':
        commands?.tidy();
        return;
      case 'reflow':
        commands?.reflow();
        return;
      case 'openFolder':
        onOpenFolder();
        return;
    }
  }

  async function openFolder(path: string) {
    const project = await folderStore.openFromSearch(path);
    if (project === null) return;
    onClose();
    router.navigate(projectPath(project.id));
  }

  function pick(target: OmniTarget) {
    if (target.kind === 'folder') {
      void openFolder(target.path);
      return;
    }
    // Close first: the dialog gives the focus back as it closes, to an old field or the search
    // button. The pick goes elsewhere, so the focus does not stay there.
    onClose();
    flushSync();
    releaseFocus();
    switch (target.kind) {
      case 'project':
        router.navigate(projectPath(target.projectId));
        return;
      case 'window':
        commands?.showItem(target.itemId);
        return;
      case 'chat':
        onReopenChat(target.agentId);
        return;
      case 'file':
        commands?.openFile(target.path);
        return;
      case 'settings':
        onSettings(target.section as SettingsSection | null);
        return;
      case 'action':
        runAction(target.action);
        return;
      case 'newChat':
        commands?.newChat(target.text);
        return;
      case 'history':
        onHistory(target.text);
        return;
      case 'usage':
        onUsage();
        return;
    }
  }
</script>

<OmniSearch
  {open}
  {initialQuery}
  {candidates}
  canCreateChat={commands !== null}
  {loading}
  error={folderStore.searchError}
  onQuery={(text: string) => {
    query = text;
  }}
  onPick={pick}
  {onClose}
/>
