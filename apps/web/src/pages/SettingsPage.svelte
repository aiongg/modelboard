<script lang="ts">
  import type { UpdateSettingsPatch, WorkspaceId } from '@modelboard/shared';
  import Dialog from '../components/atoms/Dialog.svelte';
  import DeviceSettings from '../components/organisms/DeviceSettings.svelte';
  import SettingsPanel from '../components/organisms/SettingsPanel.svelte';
  import SettingsScreen from '../components/organisms/SettingsScreen.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type { InputDevicePreference } from '../lib/core/wheel.ts';
  import { workspacePath } from '../lib/routing/routes.ts';
  import {
    getDevicePrefsStore,
    getLayoutStore,
    getRouter,
    getSettingsStore,
  } from '../lib/state/context.ts';

  interface Props {
    /** The workspace underneath; null when none is open. */
    workspaceId: WorkspaceId | null;
  }

  let { workspaceId }: Props = $props();

  const settings = getSettingsStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();

  /** The browser's back when opened in the app, so history stays tidy. */
  function close() {
    if (router.from !== null) router.back();
    else router.navigate(workspaceId ? workspacePath(workspaceId) : '/', { replace: true });
  }
</script>

{#snippet screen()}
  <SettingsScreen compact={layout.compact} onClose={close}>
    <SettingsPanel
      settings={settings.settings}
      accounts={settings.accounts}
      models={settings.models}
      error={settings.error}
      onChange={(patch: UpdateSettingsPatch) => {
        void settings.update(patch);
      }}
    />
    <DeviceSettings
      inputDevice={devicePrefs.inputDevice}
      onInputDevice={(value: InputDevicePreference) => {
        devicePrefs.setInputDevice(value);
      }}
    />
  </SettingsScreen>
{/snippet}

{#if layout.compact}
  <ItemFullscreen>{@render screen()}</ItemFullscreen>
{:else}
  <Dialog open onClose={close} label="Settings">{@render screen()}</Dialog>
{/if}
