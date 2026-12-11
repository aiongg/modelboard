<script lang="ts">
  import Select from '../atoms/Select.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    id: string;
    label: string;
    value: string;
    options: readonly SelectOption[];
    disabled?: boolean;
    onChange: (value: string) => void;
  }

  let { id, label, value, options, disabled = false, onChange }: Props = $props();
</script>

<div class="field">
  <label class="label" for={id}>{label}</label>
  <Select {id} {value} {options} {disabled} {onChange} />
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .label {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }
</style>
