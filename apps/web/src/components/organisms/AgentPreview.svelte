<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import { tap } from '../../lib/actions/tap.ts';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import { groupTranscript } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import PickupWaiting from '../molecules/PickupWaiting.svelte';
  import UsageBadge from '../molecules/UsageBadge.svelte';
  import type { AgentChatData, WindowControls } from '../types.ts';
  import ChatHeader from './ChatHeader.svelte';
  import Transcript from './Transcript.svelte';

  interface Props {
    chat: AgentChatData;
    /** From the `BoardWindow` around the agent. */
    controls: WindowControls;
    /** Show the model and usage row (small screens; a zoomed-out window is too far to read it). */
    meta: boolean;
    /** The chat should be fetched: the preview is on screen. */
    onLoad: () => void;
    /** A tap (not a drag): open the agent full screen. */
    onOpen: () => void;
  }

  let { chat, controls, meta, onLoad, onOpen }: Props = $props();

  const groups = $derived(
    groupTranscript({ entries: chat.entries, delta: chat.delta, outbox: chat.outbox }),
  );
  const modelName = $derived(
    chat.models.find((m) => m.id === chat.agent.model)?.displayName ?? chat.agent.model,
  );
  const live = $derived.by(() => {
    switch (chat.agent.status) {
      case 'queued':
        return { text: 'Queued', busy: true };
      case 'awaiting_permission':
        return { text: 'Waiting for approval', busy: false };
      case 'running':
        return chat.delta?.kind === 'text' ? null : { text: 'Thinking…', busy: true };
      default:
        return null;
    }
  });
</script>

<!-- A tap anywhere opens the chat; a drag pans the board. -->
<section
  class="preview"
  class:dragging={controls.dragging}
  aria-label="Agent: {chat.agent.title}"
  {@attach tap(onOpen)}
  {@attach whenVisible(onLoad)}
>
  <div class="content">
    <ChatHeader
      agent={chat.agent}
      accounts={chat.accounts}
      warnReread={false}
      activity={chat.activity}
      variant="preview"
    >
      {#snippet leading()}
        <span class="handle"><Icon icon={Bot} size={16} /></span>
      {/snippet}
    </ChatHeader>
    <Transcript
      {groups}
      running={chat.agent.status !== 'idle' && chat.agent.status !== 'error'}
      {live}
      loading={!chat.loaded}
      variant="preview"
      agentTitle={chat.agentTitle}
      sentChip={chat.sentChip}
      writtenChip={chat.writtenChip}
      empty={chat.agent.pendingPickup ? waiting : undefined}
    />
    {#snippet waiting()}
      {#if chat.agent.pendingPickup}
        <PickupWaiting title={chat.agent.pendingPickup.title} />
      {/if}
    {/snippet}
    {#if meta}
      <div class="meta">
        <span class="model">{modelName} · {chat.agent.effort}</span>
        <UsageBadge
          lastActivityAt={chat.agent.lastActivityAt}
          usage={chat.agent.usage}
          context={chat.agent.context}
          interactive={false}
        />
      </div>
    {/if}
  </div>
  <button type="button" class="open" onclick={onOpen}>Open chat</button>
</section>

<style>
  .preview {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    box-shadow: var(--shadow-window);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .preview.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    zoom: var(--board-preview-zoom);
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    background: var(--color-accent-soft);
    color: var(--color-accent);
  }

  .meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-2);
  }

  .model {
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* For keyboard and screen-reader users; pointers tap anywhere on the preview. */
  .open {
    position: absolute;
    bottom: var(--space-2);
    right: var(--space-2);
    opacity: 0;
    pointer-events: none;
  }

  .open:focus-visible {
    opacity: 1;
  }
</style>
