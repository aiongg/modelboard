<script lang="ts">
  import Button from '../atoms/Button.svelte';
  import Panel from '../atoms/Panel.svelte';

  interface Props {
    /** What failed and why, e.g. "Couldn't load workspaces: offline". */
    message: string;
    onRetry: () => void;
  }

  let { message, onRetry }: Props = $props();
</script>

<Panel role="alert">
  <span class="notice-text">{message}</span>
  <Button
    variant="primary"
    onclick={() => {
      onRetry();
    }}
  >
    Retry
  </Button>
</Panel>

<style>
  .notice-text {
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
