<script lang="ts">
  import Button from '../atoms/Button.svelte';

  /** The summary line that closes a task as done or drops it. */
  interface Props {
    outcome: 'done' | 'dropped';
    onConfirm: (summary: string) => void;
    onCancel: () => void;
  }

  let { outcome, onConfirm, onCancel }: Props = $props();

  let summary = $state('');
  let input = $state<HTMLTextAreaElement>();

  $effect(() => {
    input?.focus();
  });
</script>

<form
  class="close-form"
  onsubmit={(event) => {
    event.preventDefault();
    onConfirm(summary.trim());
  }}
>
  <label class="close-label" for="task-close-summary">
    {outcome === 'done' ? 'What was done?' : 'Why drop it?'}
  </label>
  <textarea
    id="task-close-summary"
    class="close-text"
    rows="3"
    placeholder="Summary (optional)"
    bind:this={input}
    bind:value={summary}
    onkeydown={(event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        onConfirm(summary.trim());
      }
    }}></textarea>
  <div class="close-choices">
    <Button type="button" onclick={onCancel}>Cancel</Button>
    <Button type="submit" variant="primary">{outcome === 'done' ? 'Done' : 'Drop'}</Button>
  </div>
</form>

<style>
  .close-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
  }

  .close-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .close-text {
    width: 100%;
    padding: var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    resize: vertical;
  }

  .close-choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
