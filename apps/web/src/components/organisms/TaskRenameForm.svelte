<script lang="ts">
  import { TASK_TITLE_MAX } from '@modelboard/shared';
  import Button from '../atoms/Button.svelte';
  import TextInput from '../atoms/TextInput.svelte';

  /** A new title for the task. */
  interface Props {
    title: string;
    onRename: (title: string) => void;
    onCancel: () => void;
  }

  let { title, onRename, onCancel }: Props = $props();

  // Starts from the title it opened with; later renames elsewhere don't overwrite typing.
  // svelte-ignore state_referenced_locally
  let value = $state(title);
  let input = $state<HTMLInputElement>();

  $effect(() => {
    input?.select();
  });

  function submit() {
    const next = value.trim();
    if (next !== '' && next !== title) onRename(next);
    else onCancel();
  }
</script>

<form
  class="rename-form"
  onsubmit={(event) => {
    event.preventDefault();
    submit();
  }}
>
  <TextInput
    bind:value
    bind:element={input}
    aria-label="Task title"
    maxlength={TASK_TITLE_MAX}
    onkeydown={(event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    }}
  />
  <div class="choices">
    <Button type="button" onclick={onCancel}>Cancel</Button>
    <Button type="submit" variant="primary">Rename</Button>
  </div>
</form>

<style>
  .rename-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
  }

  .choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
