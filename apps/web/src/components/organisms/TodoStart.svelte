<script lang="ts">
  import type { Snippet } from 'svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import Composer from '../molecules/Composer.svelte';

  /** A main column whose composer's first message starts a chat on the task: a to-do's, or a new chat's. */
  interface Props {
    brief: string | null;
    /** When the brief last changed, e.g. "3 h ago"; null when it never did. */
    briefChanged?: string | null;
    /** What the first message does. */
    hint: string;
    draft: string;
    onDraft: (text: string) => void;
    /** Starts the chat with the text as its first message after the packet. */
    onStart: (text: string) => void;
    /** Right above the message box. */
    aboveComposer?: Snippet | undefined;
  }

  let {
    brief,
    briefChanged = null,
    hint,
    draft,
    onDraft,
    onStart,
    aboveComposer,
  }: Props = $props();
</script>

<div class="todo">
  <div class="body">
    {#if brief}
      <div class="brief">
        {#if briefChanged}<span class="changed">Brief · changed {briefChanged}</span>{/if}
        <Markdown source={brief} />
      </div>
    {/if}
    <p class="none">{hint}</p>
  </div>
  <div class="footer">
    {@render aboveComposer?.()}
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

  .changed {
    display: block;
    margin-bottom: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .none {
    margin: 0 auto;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  /* Gives up height to the composer's field when the screen is short. */
  .footer {
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    gap: var(--space-2);
    min-height: 0;
    padding: var(--space-2) var(--space-3) var(--keyboard-safe-bottom, 0px);
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
  }
</style>
