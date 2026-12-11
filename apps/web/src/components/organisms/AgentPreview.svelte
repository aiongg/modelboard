<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import { tap } from '../../lib/actions/tap.ts';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import { groupTranscript, hasPendingPermission } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import UsageBadge from '../molecules/UsageBadge.svelte';
  import type { AgentChatData, WindowControls } from '../types.ts';
  import ChatHeader from './ChatHeader.svelte';
  import Transcript from './Transcript.svelte';

  interface Props {
    chat: AgentChatData;
    /** From the `BoardWindow` around the agent: the header still moves the window. */
    controls: WindowControls;
    /** The chat should be fetched: the preview is on screen. */
    onLoad: () => void;
    /** A tap (not a drag): open the agent full screen. */
    onOpen: () => void;
  }

  let { chat, controls, onLoad, onOpen }: Props = $props();

  const groups = $derived(
    groupTranscript({ entries: chat.entries, delta: chat.delta, outbox: chat.outbox }),
  );
  const modelName = $derived(
    chat.models.find((m) => m.id === chat.agent.model)?.displayName ?? chat.agent.model,
  );
  const attention = $derived(
    chat.agent.status === 'awaiting_permission' || hasPendingPermission(chat.entries),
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

<!-- A tap anywhere opens the chat; the header also drags the window, the body pans the board. -->
<section
  class="preview"
  class:dragging={controls.dragging}
  class:attention
  aria-label="Agent: {chat.agent.title}"
  {@attach tap(onOpen)}
  {@attach whenVisible(onLoad)}
>
  <div class="content">
    <ChatHeader
      agent={chat.agent}
      accounts={chat.accounts}
      warnReread={false}
      {attention}
      variant="preview"
      attach={controls.dragHandle}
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
    />
    <div class="meta">
      <span class="model">{modelName} · {chat.agent.effort}</span>
      <UsageBadge
        lastActivityAt={chat.agent.lastActivityAt}
        usage={chat.agent.usage}
        context={chat.agent.context}
        interactive={false}
      />
    </div>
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

  .preview.attention {
    border-color: var(--color-accent);
    box-shadow:
      0 0 0 3px var(--color-accent-soft),
      var(--shadow-window);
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
