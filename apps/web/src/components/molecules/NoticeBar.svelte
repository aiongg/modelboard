<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import IconButton from '../atoms/IconButton.svelte';

  /**
   * A short message over the view, with one button (Undo). A plain notice goes away after
   * `seconds`; an error stays until dismissed.
   */
  interface Props {
    text: string;
    actionLabel?: string | undefined;
    onAction?: (() => void) | undefined;
    onDismiss: () => void;
    error?: boolean;
    seconds?: number;
  }

  let { text, actionLabel, onAction, onDismiss, error = false, seconds = 5 }: Props = $props();

  $effect(() => {
    if (error) return;
    const timer = setTimeout(onDismiss, seconds * 1000);
    return () => {
      clearTimeout(timer);
    };
  });
</script>

<div class="notice" class:error role={error ? 'alert' : 'status'}>
  <span class="text">{text}</span>
  {#if actionLabel && onAction}
    <button type="button" class="action" onclick={onAction}>{actionLabel}</button>
  {/if}
  {#if error}
    <IconButton icon={X} label="Dismiss" size="sm" onclick={onDismiss} />
  {/if}
</div>

<style>
  .notice {
    position: fixed;
    bottom: calc(96px + env(safe-area-inset-bottom, 0px));
    left: 50%;
    /* Over the phone's full-screen views too, which sit over the top bar. */
    z-index: calc(var(--z-topbar) + 2);
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: max-content;
    max-width: calc(100% - 32px);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-tooltip-bg);
    color: var(--color-tooltip-ink);
    font-size: var(--text-sm);
    transform: translateX(-50%);
    box-shadow: var(--shadow-panel);
  }

  .error {
    border-left: 3px solid var(--color-danger);
  }

  .text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .action {
    min-height: 32px;
    padding: 0 var(--space-2);
    border: 0;
    background: transparent;
    color: #8fb0ff;
    font: inherit;
    font-weight: var(--weight-medium);
    cursor: pointer;
  }

  @media (pointer: coarse) {
    .action {
      min-height: 48px;
    }
  }
</style>
