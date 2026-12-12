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

<div class="settings">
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
</div>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
</style>
