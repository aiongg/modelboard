<script lang="ts">
  import { accountRefOf } from '@modelboard/shared';
  import type {
    AccountRef,
    ConnectHubInput,
    MachineId,
    MachineSummary,
    McpServer,
    UpdateSettingsPatch,
    ProjectColor,
    ProjectId,
    ProjectKey,
  } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import Dialog from '../components/atoms/Dialog.svelte';
  import AccountsSettings from '../components/organisms/AccountsSettings.svelte';
  import AgentDefaultsSettings from '../components/organisms/AgentDefaultsSettings.svelte';
  import AutoAccountSettings from '../components/organisms/AutoAccountSettings.svelte';
  import BoardSettings from '../components/organisms/BoardSettings.svelte';
  import HubLinkSettings from '../components/organisms/HubLinkSettings.svelte';
  import IdleChatSettings from '../components/organisms/IdleChatSettings.svelte';
  import McpSettings from '../components/organisms/McpSettings.svelte';
  import ProjectsSettings from '../components/organisms/ProjectsSettings.svelte';
  import NotificationSettings from '../components/organisms/NotificationSettings.svelte';
  import MachinesSettings from '../components/organisms/MachinesSettings.svelte';
  import SettingsScreen from '../components/organisms/SettingsScreen.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type { PlanUsage, SettingsSectionView } from '../components/types.ts';
  import { accountGroups } from '../lib/core/accountGroups.ts';
  import { quotaKey } from '../lib/core/quota.ts';
  import type { RetentionWarning } from '../lib/core/retention.ts';
  import {
    parseRoute,
    SETTINGS_SECTIONS,
    settingsPath,
    boardPath,
    type SettingsSection,
  } from '../lib/routing/routes.ts';
  import {
    getAccountsStore,
    getChatActivityStore,
    getHubLinkStore,
    getLayoutStore,
    getMachinesStore,
    getPairingStore,
    getProjectsStore,
    getMcpStore,
    getPushStore,
    getRouter,
    getSettingsStore,
    getTasksStore,
    getTextDrafts,
  } from '../lib/state/context.ts';
  import { parseOAuthReturn, withoutOAuthReturn, type McpForm } from '../lib/core/mcpForm.ts';
  import { quotaSources } from './agentChat.ts';
  import { deleteBlock, sortProjectRows } from './projectRows.ts';
  import { SETTINGS_SECTION_VIEWS } from './settingsSections.ts';

  interface Props {
    /** The project underneath; null when none is open. */
    projectId: ProjectId | null;
    section: SettingsSection | null;
    /** Accounts, here and on every machine, where Claude Code deletes chat history early. */
    retentionWarnings: readonly RetentionWarning[];
  }

  let { projectId, section, retentionWarnings }: Props = $props();

  const settings = getSettingsStore();
  const layout = getLayoutStore();
  const router = getRouter();
  const machines = getMachinesStore();
  const pairing = getPairingStore();
  const hubLink = getHubLinkStore();
  const accounts = getAccountsStore();
  const push = getPushStore();
  const mcp = getMcpStore();

  // Coming back from a sign-in: show its result once and drop it from the address.
  const oauthNotice = parseOAuthReturn(window.location.search);
  if (oauthNotice) {
    const { pathname, search, hash } = window.location;
    history.replaceState(history.state, '', pathname + withoutOAuthReturn(search) + hash);
  }
  const textDrafts = getTextDrafts();
  const projects = getProjectsStore();
  const tasksStore = getTasksStore();
  const chatActivity = getChatActivityStore();

  /** Chats of each project row that are working now or waiting to. */
  const runningByProject = $derived.by(() => {
    const counts = new SvelteMap<ProjectId, number>();
    for (const chat of chatActivity.chats) {
      if (
        chat.status === 'running' ||
        chat.status === 'queued' ||
        chat.status === 'awaiting_permission'
      ) {
        counts.set(chat.projectId, (counts.get(chat.projectId) ?? 0) + 1);
      }
    }
    return counts;
  });
  const openTasksByProject = $derived.by(() => {
    const counts = new SvelteMap<ProjectId, number>();
    for (const task of tasksStore.open) {
      counts.set(task.projectId, (counts.get(task.projectId) ?? 0) + 1);
    }
    return counts;
  });
  const sum = (ids: readonly ProjectId[], counts: ReadonlyMap<ProjectId, number>): number =>
    ids.reduce((total, id) => total + (counts.get(id) ?? 0), 0);

  $effect(() => {
    if (current === 'notifications') void push.load();
    if (current === 'mcp') void mcp.load();
  });

  const sections: readonly SettingsSectionView[] = SETTINGS_SECTION_VIEWS;

  // Large screens always have a section beside the list.
  const current = $derived(section ?? (layout.compact ? null : SETTINGS_SECTIONS[0]));

  const POLL_MS = 3000;
  let adding = $state(false);

  // While Machines is shown: the link status is read, a link that is still connecting is
  // watched, and an open pairing code is checked for the machine that uses it.
  $effect(() => {
    if (current !== 'machines') return;
    void machines.load();
    void hubLink.load();
    const timer = setInterval(() => {
      if (hubLink.status?.state === 'connecting') void hubLink.load();
      if (pairing.code !== null) void pairing.refresh();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      adding = false;
      pairing.stop();
    };
  });

  function startAdding() {
    adding = true;
    void pairing.start();
  }

  function stopAdding() {
    adding = false;
    pairing.stop();
  }

  const quotaFrom = quotaSources(machines);
  const groups = $derived(
    accountGroups({
      instances: [
        { machine: null, name: 'This computer', online: true },
        ...machines.list.map((m) => ({
          machine: m.id,
          name: m.name,
          online: m.online,
          held: m.mode === 'runner',
        })),
      ],
      answers: accounts.answers,
      settings: (machine) => settings.of(machine).settings,
    }),
  );

  // While Accounts is shown: the accounts and plan usage of the instances asked.
  $effect(() => {
    if (current !== 'accounts') return;
    const asked = quotaFrom.asked();
    untrack(() => {
      accounts.load(asked);
      settings.loadQuotaFrom(asked);
    });
  });

  type Machine = MachineId | null;

  /** What a write stores for the account named `name` on `machine` (`accountRefOf`). */
  function refOf(machine: Machine, name: string): AccountRef {
    const account = settings.of(machine).accounts.find((a) => a.name === name);
    return account === undefined ? name : accountRefOf(account);
  }

  function planUsage(machine: Machine, name: string): PlanUsage | null {
    const shared = settings.quota(machine, name);
    if (shared === null) return null;
    return {
      reading: shared.reading,
      from: shared.machine === machine ? null : quotaFrom.name(shared.machine),
    };
  }

  const accountActions = {
    onRename: (machine: Machine, name: string, label: string | null) => {
      const ref = refOf(machine, name);
      // A label kept under the name from earlier writes goes once it is kept by email.
      const labels = ref === name ? { [name]: label } : { [ref]: label, [name]: null };
      void settings.update({ accountLabels: labels }, machine);
    },
    onMakeDefault: (machine: Machine, name: string | null) => {
      void settings.update(
        { defaultAccount: name === null ? null : refOf(machine, name) },
        machine,
      );
    },
    onAdd: (machine: Machine, name: string) => accounts.add(machine, name),
    onSignIn: (machine: Machine, name: string) => {
      void accounts.startLogin(machine, name);
    },
    onSubmitCode: (machine: Machine, name: string, code: string) => {
      void accounts.submitCode(machine, name, code);
    },
    onCloseSignIn: (machine: Machine, name: string) => {
      void accounts.cancelLogin(machine, name);
    },
    onSignOut: (machine: Machine, name: string) => accounts.logout(machine, name),
  };

  /** A small screen stacks the section on the list; a large one swaps it in place. */
  function select(id: string) {
    const next = SETTINGS_SECTIONS.find((s) => s === id);
    if (next) router.navigate(settingsPath(projectId, next), { replace: !layout.compact });
  }

  /** The browser's back when the list is behind, so history stays tidy. */
  function backToList() {
    if (router.from !== null && parseRoute(router.from).kind === 'settings') router.back();
    else router.navigate(settingsPath(projectId), { replace: true });
  }

  function close() {
    router.dismiss(boardPath());
  }

  function update(patch: UpdateSettingsPatch) {
    void settings.update(patch);
  }
</script>

{#snippet screen()}
  <SettingsScreen
    compact={layout.compact}
    {sections}
    {current}
    error={settings.error}
    onSelect={select}
    onBack={backToList}
    onClose={close}
  >
    {#if current === 'agents'}
      <AgentDefaultsSettings
        settings={settings.settings}
        accounts={settings.accounts}
        models={settings.models}
        {retentionWarnings}
        onChange={update}
      />
    {:else if current === 'accounts'}
      <AutoAccountSettings settings={settings.settings} onChange={update} />
      <AccountsSettings
        automatic={settings.settings.autoAccount}
        {groups}
        busy={(machine: Machine, name: string) => accounts.busy.has(quotaKey(machine, name))}
        error={(machine: Machine, name: string) =>
          accounts.errors.get(quotaKey(machine, name)) ?? null}
        usage={planUsage}
        {...accountActions}
      />
    {:else if current === 'idle'}
      <IdleChatSettings settings={settings.settings} onChange={update} />
    {:else if current === 'board'}
      <BoardSettings settings={settings.settings} onChange={update} />
    {:else if current === 'projects'}
      <ProjectsSettings
        projects={sortProjectRows(
          projects.shown.map((p) => ({
            id: p.id,
            label: projects.label(p),
            path: projects.pathOf(p),
            key: p.key,
            color: p.color,
            deleteBlock: deleteBlock(
              sum(projects.membersOf(p.id), openTasksByProject),
              sum(projects.membersOf(p.id), runningByProject),
            ),
            folders: projects.membersOf(p.id).flatMap((m) => {
              const folder = projects.all.get(m);
              return folder
                ? [
                    {
                      id: folder.id,
                      path: projects.pathOf(folder),
                      machineName: projects.machineLabel(projects.computerOf(folder.id)),
                    },
                  ]
                : [];
            }),
          })),
        )}
        onCombine={(id: ProjectId, target: ProjectId) => {
          update({ projectLinks: { [id]: target } });
        }}
        onSeparate={(id: ProjectId) => {
          update({ projectLinks: { [id]: 'separate' } });
        }}
        onSave={(id: ProjectId, patch: { key?: ProjectKey; color?: ProjectColor }) =>
          projects.edit(id, patch)}
        onDelete={(id: ProjectId) => projects.deleteProject(id)}
      />
    {:else if current === 'mcp'}
      <McpSettings
        servers={mcp.servers}
        loaded={mcp.loaded}
        error={mcp.error}
        projects={projects.shown.map((p) => ({
          id: p.id,
          key: p.key,
          path: p.path,
          label: `${p.key} · ${projects.label(p)}`,
        }))}
        projectKey={(id: ProjectId) => projects.all.get(id)?.key ?? 'Project'}
        home={projects.homeDir}
        statusOf={(id: string) => mcp.statusOf(id)}
        hasKey={(id: string) => mcp.keyOf(id) !== undefined}
        drafts={textDrafts}
        notice={oauthNotice}
        onConnect={async (id: string) => {
          const url = await mcp.connectOAuth(id, window.location.pathname);
          window.location.assign(url);
        }}
        onDisconnect={(id: string) => mcp.disconnectOAuth(id)}
        newId={() => crypto.randomUUID()}
        onSave={(form: McpForm, key: string) => mcp.save(form, key)}
        onToggle={(server: McpServer, on: boolean) => mcp.setEnabled(server, on)}
        onCheck={(id: string) => mcp.check(id)}
        onRemove={(id: string) => mcp.remove(id)}
      />
    {:else if current === 'machines'}
      <MachinesSettings
        machines={machines.list}
        settings={settings.loaded ? settings.settings : null}
        onChange={update}
        hub={machines.hub}
        loaded={machines.loaded}
        listedAt={machines.listedAt}
        error={machines.error}
        boardAddress={location.origin}
        {adding}
        code={pairing.code}
        connected={pairing.connected}
        preparing={pairing.busy}
        pairingError={pairing.error}
        busy={machines.busy}
        onAdd={startAdding}
        onCloseAdd={stopAdding}
        onRename={(machine: MachineSummary, name: string) => machines.rename(machine.id, name)}
        onAllowAgents={(machine: MachineSummary, allow: boolean) => {
          void machines.setAllowAgents(machine.id, allow);
        }}
        onRemove={(machine: MachineSummary) => machines.remove(machine.id)}
        onMovePreview={(machine: MachineSummary) => machines.movePreview(machine.id)}
        onMove={(machine: MachineSummary) => machines.move(machine.id)}
      />
      <HubLinkSettings
        status={hubLink.status}
        busy={hubLink.busy}
        error={hubLink.error}
        onConnect={(input: ConnectHubInput) => hubLink.connect(input)}
        onDisconnect={() => {
          void hubLink.disconnect();
        }}
      />
    {:else}
      <NotificationSettings
        blocker={push.blocker}
        enabled={push.enabled}
        busy={push.busy}
        tested={push.tested}
        error={push.error}
        onToggle={(on: boolean) => {
          void (on ? push.enable() : push.disable());
        }}
        onTest={() => {
          void push.sendTest();
        }}
      />
    {/if}
  </SettingsScreen>
{/snippet}

{#if layout.compact}
  <ItemFullscreen>{@render screen()}</ItemFullscreen>
{:else}
  <Dialog open onClose={close} placement="wide" label="Settings">{@render screen()}</Dialog>
{/if}
