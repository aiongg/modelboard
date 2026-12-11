<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import X from '@lucide/svelte/icons/x';
  import { isBusy } from '../../lib/core/agentStatus.ts';
  import { hasPendingPermission } from '../../lib/core/transcript.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';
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

  let confirming = $state(false);
  let closeButton = $state<HTMLElement>();

  function requestClose() {
    if (confirming) confirming = false;
    else if (isBusy(chat.agent.status)) confirming = true;
    else onClose();
  }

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
  class:active={controls.active}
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
      <span class="close" data-drag-ignore bind:this={closeButton}>
        <IconButton icon={X} label="Close agent window" size="sm" onclick={requestClose} />
        <Popover
          open={confirming}
          onClose={() => {
            confirming = false;
          }}
          label="Close this agent?"
          anchor={closeButton}
          align="end"
          width="260px"
        >
          <div class="confirm">
            <p>This agent is still working. Closing stops it.</p>
            <div class="choices">
              <Button
                onclick={() => {
                  confirming = false;
                }}
              >
                Cancel
              </Button>
              <Button variant="primary" onclick={onClose}>Stop and close</Button>
            </div>
          </div>
        </Popover>
      </span>
    {/snippet}
  </AgentChat>
</section>

<style>
  /* No overflow clipping: header popovers may extend past the window. */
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

  .agent.active {
    border-color: var(--color-border-strong);
    box-shadow:
      0 0 0 1px var(--color-border-strong),
      var(--shadow-window);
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
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .confirm {
    padding: var(--space-3);
    font-size: var(--text-sm);
  }

  .confirm p {
    margin: 0 0 var(--space-3);
  }

  .choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
