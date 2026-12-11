<script lang="ts">
  import type { UpdateSettingsPatch, WorkspaceId } from '@modelboard/shared';
  import Dialog from '../components/atoms/Dialog.svelte';
  import AgentDefaultsSettings from '../components/organisms/AgentDefaultsSettings.svelte';
  import BoardSettings from '../components/organisms/BoardSettings.svelte';
  import DeviceSettings from '../components/organisms/DeviceSettings.svelte';
  import IdleChatSettings from '../components/organisms/IdleChatSettings.svelte';
  import SettingsScreen from '../components/organisms/SettingsScreen.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type { SettingsSectionView } from '../components/types.ts';
  import type { RetentionWarning } from '../lib/core/retention.ts';
  import type { InputDevicePreference } from '../lib/core/wheel.ts';
  import {
    parseRoute,
    SETTINGS_SECTIONS,
    settingsPath,
    workspacePath,
    type SettingsSection,
  } from '../lib/routing/routes.ts';
  import {
    getDevicePrefsStore,
    getLayoutStore,
    getRouter,
    getSettingsStore,
  } from '../lib/state/context.ts';
  import { SETTINGS_SECTION_VIEWS } from './settingsSections.ts';

  interface Props {
    /** The workspace underneath; null when none is open. */
    workspaceId: WorkspaceId | null;
    section: SettingsSection | null;
    /** Accounts, here and on every machine, where Claude Code deletes chat history early. */
    retentionWarnings: readonly RetentionWarning[];
  }

  let { workspaceId, section, retentionWarnings }: Props = $props();

  const settings = getSettingsStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();

  const sections: readonly SettingsSectionView[] = SETTINGS_SECTION_VIEWS;

  // Large screens always have a section beside the list.
  const current = $derived(section ?? (layout.compact ? null : SETTINGS_SECTIONS[0]));

  /** A small screen stacks the section on the list; a large one swaps it in place. */
  function select(id: string) {
    const next = SETTINGS_SECTIONS.find((s) => s === id);
    if (next) router.navigate(settingsPath(workspaceId, next), { replace: !layout.compact });
  }

  /** The browser's back when the list is behind, so history stays tidy. */
  function backToList() {
    if (router.from !== null && parseRoute(router.from).kind === 'settings') router.back();
    else router.navigate(settingsPath(workspaceId), { replace: true });
  }

  function close() {
    router.dismiss(workspaceId ? workspacePath(workspaceId) : '/');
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
    {:else if current === 'idle'}
      <IdleChatSettings settings={settings.settings} onChange={update} />
    {:else if current === 'board'}
      <BoardSettings settings={settings.settings} onChange={update} />
    {:else}
      <DeviceSettings
        inputDevice={devicePrefs.inputDevice}
        onInputDevice={(value: InputDevicePreference) => {
          devicePrefs.setInputDevice(value);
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
