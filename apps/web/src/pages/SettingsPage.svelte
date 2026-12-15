<script lang="ts">
  import type {
    ConnectHubInput,
    MachineId,
    MachineSummary,
    UpdateSettingsPatch,
    ProjectColor,
    ProjectId,
    ProjectKey,
  } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import Dialog from '../components/atoms/Dialog.svelte';
  import AccountsSettings from '../components/organisms/AccountsSettings.svelte';
  import AgentDefaultsSettings from '../components/organisms/AgentDefaultsSettings.svelte';
  import BoardSettings from '../components/organisms/BoardSettings.svelte';
  import HubLinkSettings from '../components/organisms/HubLinkSettings.svelte';
  import IdleChatSettings from '../components/organisms/IdleChatSettings.svelte';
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
    getHubLinkStore,
    getLayoutStore,
    getMachinesStore,
    getPairingStore,
    getProjectsStore,
    getPushStore,
    getRouter,
    getSettingsStore,
  } from '../lib/state/context.ts';
  import { quotaSources } from './agentChat.ts';
  import { sortProjectRows } from './projectRows.ts';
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
  const projects = getProjectsStore();

  $effect(() => {
    if (current === 'notifications') void push.load();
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

  // While Accounts is shown: each online instance's accounts and plan usage, asked of each on
  // its own, again when a machine comes online.
  $effect(() => {
    if (current !== 'accounts') return;
    const online = quotaFrom.online();
    untrack(() => {
      accounts.load(online);
      settings.loadQuotaFrom(online);
    });
  });

  type Machine = MachineId | null;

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
      void settings.update({ accountLabels: { [name]: label } }, machine);
    },
    onMakeDefault: (machine: Machine, name: string | null) => {
      void settings.update({ defaultAccount: name }, machine);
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
      <AccountsSettings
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
      />
    {:else if current === 'machines'}
      <MachinesSettings
        machines={machines.list}
        loaded={machines.loaded}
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
