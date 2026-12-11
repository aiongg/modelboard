<script lang="ts">
  import type { HTMLSelectAttributes } from 'svelte/elements';
  import type { SelectOption } from '../types.ts';

  interface Props extends Omit<HTMLSelectAttributes, 'value' | 'onchange' | 'children'> {
    value: string;
    options: readonly SelectOption[];
    onChange: (value: string) => void;
  }

  let { value, options, onChange, ...rest }: Props = $props();
</script>

<select
  {...rest}
  class="select"
  {value}
  onchange={(event) => {
    onChange(event.currentTarget.value);
  }}
>
  {#each options as option (option.value)}
    <option value={option.value}>{option.label}</option>
  {/each}
</select>

<style>
  .select {
    width: 100%;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font-size: var(--text-sm);
  }
</style>
