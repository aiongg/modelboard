<script lang="ts">
  import Markdown from '../atoms/Markdown.svelte';
  import Composer from '../molecules/Composer.svelte';

  /**
   * A to-do's main column: its brief, "No session yet", and the composer whose first message
   * starts session 1.
   */
  interface Props {
    brief: string | null;
    draft: string;
    onDraft: (text: string) => void;
    /** Starts the session with the text as its first message after the packet. */
    onStart: (text: string) => void;
  }

  let { brief, draft, onDraft, onStart }: Props = $props();
</script>

<div class="todo">
  <div class="body">
    {#if brief}
      <div class="brief"><Markdown source={brief} /></div>
    {/if}
    <p class="none">No session yet. Your first message starts one.</p>
  </div>
  <div class="footer">
    <Composer
      running={false}
      compact={false}
      {draft}
      attachments={[]}
      {onDraft}
      onSend={(text: string) => {
        onStart(text);
        return true;
      }}
      onStop={() => undefined}
      onDetach={() => undefined}
      onOpenItem={() => undefined}
      commands={[]}
      onNeedCommands={() => undefined}
    />
  </div>
</div>

<style>
  .todo {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 720px;
    margin: 0 auto;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-4) var(--space-3);
    font-size: var(--text-chat);
  }

  .brief {
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .none {
    margin: 0 auto;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .footer {
    flex: none;
    padding: var(--space-2) var(--space-3) var(--keyboard-safe-bottom, 0px);
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
  }
</style>
