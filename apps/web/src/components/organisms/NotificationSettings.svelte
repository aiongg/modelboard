<script lang="ts">
  import Button from '../atoms/Button.svelte';

  interface Props {
    /** Why this device cannot get notifications; null when it can. */
    blocker: string | null;
    enabled: boolean;
    busy: boolean;
    /** The sample notification was sent. */
    tested: boolean;
    error: string | null;
    onToggle: (on: boolean) => void;
    onTest: () => void;
  }

  let { blocker, enabled, busy, tested, error, onToggle, onTest }: Props = $props();
</script>

<div class="settings">
  <label class="check">
    <input
      type="checkbox"
      checked={enabled}
      disabled={busy || (blocker !== null && !enabled)}
      onchange={(event) => {
        const box = event.currentTarget;
        const on = box.checked;
        // The box shows what the server has until it answers.
        box.checked = enabled;
        onToggle(on);
      }}
    />
    Notify this device
  </label>
  <p class="hint">
    A notification arrives when a task asks you something, stalls, or waits for your review. Tapping
    it opens the task. This setting applies to this device only.
  </p>
  {#if blocker}
    <p class="hint" role="status">{blocker}</p>
  {/if}
  {#if enabled}
    <div class="row">
      <Button variant="outline" disabled={busy} onclick={onTest}>Send a test notification</Button>
      {#if tested}<span class="hint" role="status">Sent.</span>{/if}
    </div>
  {/if}
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
</div>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--touch-min);
    font-size: var(--text-sm);
  }

  .check input {
    flex: none;
    width: 20px;
    height: 20px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  .hint {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }
</style>
