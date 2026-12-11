<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import X from '@lucide/svelte/icons/x';
  import { hasPendingPermission } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { AgentChatActions, AgentChatData, WindowControls } from '../types.ts';
  import AgentChat from './AgentChat.svelte';

  interface Props {
    chat: AgentChatData;
    actions: AgentChatActions;
    /** From the `BoardWindow` around the agent. */
    controls: WindowControls;
    onClose: () => void;
  }

  let { chat, actions, controls, onClose }: Props = $props();

  const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  const attention = $derived(
    chat.agent.status === 'awaiting_permission' || hasPendingPermission(chat.entries),
  );

  function onHandleKeydown(event: KeyboardEvent) {
    const move = ARROWS[event.key];
    if (!move) return;
    event.preventDefault();
    const step = event.shiftKey ? 4 : 1;
    controls.nudge(move[0] * step, move[1] * step);
  }
</script>

<section
  class="agent"
  class:dragging={controls.dragging}
  class:attention
  aria-label="Agent: {chat.agent.title}"
>
  <AgentChat {chat} {actions} variant="window" compact={false} headerAttach={controls.dragHandle}>
    {#snippet leading()}
      <button
        type="button"
        class="handle"
        aria-label="Move agent window (drag, or use the arrow keys)"
        onkeydown={onHandleKeydown}
      >
        <Icon icon={Bot} size={16} />
      </button>
    {/snippet}
    {#snippet trailing()}
      <span class="close" data-drag-ignore>
        <IconButton icon={X} label="Close agent window" size="sm" onclick={onClose} />
      </span>
    {/snippet}
  </AgentChat>
</section>

<style>
  .agent {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    box-shadow: var(--shadow-window);
    transition:
      box-shadow var(--duration-medium) var(--ease-out),
      border-color var(--duration-medium) var(--ease-out);
  }

  /* Popovers from the header may extend past the window, so only the transcript clips. */
  .agent :global(.transcript) {
    overflow: hidden;
  }

  .agent :global(.chat) {
    border-radius: inherit;
  }

  .agent.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .agent.dragging :global(.header) {
    cursor: grabbing;
  }

  .agent.attention {
    border-color: var(--color-accent);
    box-shadow:
      0 0 0 3px var(--color-accent-soft),
      var(--shadow-window);
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    cursor: inherit;
  }

  .close {
    display: inline-flex;
    flex: none;
  }
</style>
