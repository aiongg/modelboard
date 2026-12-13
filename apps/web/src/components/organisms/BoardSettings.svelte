<script lang="ts">
  import {
    CODE_WIDTHS,
    type CodeWidth,
    type Settings,
    type UpdateSettingsPatch,
  } from '@modelboard/shared';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    settings: Settings;
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, onChange }: Props = $props();

  const CODE_WIDTH_OPTIONS: SelectOption[] = CODE_WIDTHS.map((width) => ({
    value: width,
    label: width === 'none' ? 'No limit' : `${width} columns`,
  }));
</script>

<div class="settings">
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
