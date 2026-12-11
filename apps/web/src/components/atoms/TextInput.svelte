<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLInputAttributes, 'value'> {
    value: string;
    /** The input element, for focusing it. */
    element?: HTMLInputElement | undefined;
  }

  let { value = $bindable(), element = $bindable(), type = 'text', ...rest }: Props = $props();
</script>

<input {...rest} {type} class="input" bind:value bind:this={element} />

<style>
  .input {
    width: 100%;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font-size: var(--text-sm);
  }

  .input::placeholder {
    color: var(--color-ink-muted);
  }
</style>
