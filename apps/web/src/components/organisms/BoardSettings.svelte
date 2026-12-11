<script lang="ts">
  import {
    CODE_WIDTHS,
    WINDOW_SIZE_DOTS,
    WINDOW_SIZES,
    type CodeWidth,
    type Settings,
    type UpdateSettingsPatch,
    type WindowSize,
  } from '@modelboard/shared';
  import { dotsLabel } from '../../lib/core/windowGeometry.ts';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    settings: Settings;
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, onChange }: Props = $props();

  const LABELS: Record<WindowSize, string> = { small: 'Small', medium: 'Medium', large: 'Large' };
  const options: SelectOption[] = WINDOW_SIZES.map((size) => ({
    value: size,
    label: `${LABELS[size]}: ${dotsLabel(WINDOW_SIZE_DOTS[size])} dots`,
  }));

  const CODE_WIDTH_OPTIONS: SelectOption[] = CODE_WIDTHS.map((width) => ({
    value: width,
    label: width === 'none' ? 'No limit' : `${width} columns`,
  }));
</script>

<div class="settings">
  <SelectField
    id="settings-window-size"
    label="New window size"
    value={settings.windowSize}
    {options}
    onChange={(value: string) => {
      const size = WINDOW_SIZES.find((s) => s === value);
      if (size) onChange({ windowSize: size });
    }}
  />
  <p class="hint">
    Width × height in grid dots of new agent, GitHub and file windows, including those agents open.
    Notes and windows already on the board keep their size.
  </p>
  <SelectField
    id="settings-code-width"
    label="Code width"
    value={settings.codeWidth}
    options={CODE_WIDTH_OPTIONS}
    onChange={(value: string) => {
      const width: CodeWidth | undefined = CODE_WIDTHS.find((w) => w === value);
      if (width) onChange({ codeWidth: width });
    }}
  />
  <p class="hint">
    The most columns of code a file window's "Fit width" makes room for. New file windows fit their
    width when they open.
  </p>
</div>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .hint {
    margin: calc(var(--space-2) * -1) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }
</style>
