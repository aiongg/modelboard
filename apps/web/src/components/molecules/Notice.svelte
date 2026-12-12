<script lang="ts">
  import Button from '../atoms/Button.svelte';
  import Panel from '../atoms/Panel.svelte';

  interface Props {
    /** `alert` for failures. */
    role: 'status' | 'alert';
    text: string;
    /** A button after the text. */
    action?: { label: string; primary?: boolean; run: () => void };
  }

  let { role, text, action }: Props = $props();
</script>

<Panel {role}>
  <span class="notice-text">{text}</span>
  {#if action}
    <Button variant={action.primary === true ? 'primary' : 'ghost'} onclick={action.run}>
      {action.label}
    </Button>
  {/if}
</Panel>

<style>
  .notice-text {
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
