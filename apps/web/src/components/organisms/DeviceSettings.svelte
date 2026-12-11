<script lang="ts">
  import { INPUT_DEVICE_PREFERENCES, type InputDevicePreference } from '../../lib/core/wheel.ts';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    inputDevice: InputDevicePreference;
    onInputDevice: (value: InputDevicePreference) => void;
  }

  let { inputDevice, onInputDevice }: Props = $props();

  const LABELS: Record<InputDevicePreference, string> = {
    auto: 'Auto',
    mouse: 'Mouse: wheel zooms',
    trackpad: 'Trackpad: scroll pans, pinch zooms',
  };
  const options: SelectOption[] = INPUT_DEVICE_PREFERENCES.map((value) => ({
    value,
    label: LABELS[value],
  }));
</script>

<section class="settings" aria-labelledby="device-settings-title">
  <h2 id="device-settings-title" class="title">This device</h2>
  <SelectField
    id="device-input"
    label="Pointing device"
    value={inputDevice}
    {options}
    onChange={(value: string) => {
      const known = INPUT_DEVICE_PREFERENCES.find((p) => p === value);
      if (known) onInputDevice(known);
    }}
  />
</section>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .title {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }
</style>
