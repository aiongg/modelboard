<script lang="ts">
  import Button from '../atoms/Button.svelte';

  interface Props {
    /** The old chat's title. */
    title: string;
    /** Opens the old chat; absent when it has no window or the view is a preview. */
    onOpenFrom?: (() => void) | undefined;
    /** Starts the chat with the old chat's context and the composer's message; absent in a preview. */
    onContinue?: (() => void) | undefined;
    /** The composer's files are still uploading. */
    disabled?: boolean;
  }

  let { title, onOpenFrom, onContinue, disabled = false }: Props = $props();
</script>

<div class="waiting">
  <p class="from">
    Picks up from
    {#if onOpenFrom}
      <button type="button" class="link" onclick={onOpenFrom}>{title}</button>
    {:else}
      <span class="title">{title}</span>
    {/if}
  </p>
  {#if onContinue}
    <Button variant="primary" {disabled} onclick={onContinue}>Continue</Button>
  {/if}
</div>

<style>
  .waiting {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    min-height: 120px;
    text-align: center;
  }

  .from {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .title,
  .link {
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    font-size: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
</style>
