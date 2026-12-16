<script lang="ts">
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';

  interface Props {
    /** The question first, then what stops. */
    lines: readonly string[];
    onConfirm: () => void;
    onCancel: () => void;
  }

  let { lines, onConfirm, onCancel }: Props = $props();
</script>

<Dialog open placement="confirm" label="Rewind to here" onClose={onCancel}>
  <div class="content">
    {#each lines as line (line)}
      <p class="confirm">{line}</p>
    {/each}
    <div class="actions">
      <Button size="lg" variant="outline" onclick={onCancel}>Cancel</Button>
      <Button size="lg" variant="primary" onclick={onConfirm}>Rewind</Button>
    </div>
  </div>
</Dialog>

<style>
  .content {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
  }

  .confirm {
    margin: 0;
    font-size: var(--text-sm);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }
</style>
