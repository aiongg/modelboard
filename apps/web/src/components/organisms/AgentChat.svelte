<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { AgentConfigFields, MessageId, PermissionRequestId } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import { groupTranscript, hasPendingPermission, hasTurns } from '../../lib/core/transcript.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import { escape } from '../../lib/actions/escape.ts';
  import { isBusy } from '../../lib/core/agentStatus.ts';
  import Composer from '../molecules/Composer.svelte';
  import ModelEffortPicker from '../molecules/ModelEffortPicker.svelte';
  import UsageBadge from '../molecules/UsageBadge.svelte';
  import type { AgentChatActions, AgentChatData } from '../types.ts';
  import ChatHeader from './ChatHeader.svelte';
  import Transcript from './Transcript.svelte';

  interface Props {
    chat: AgentChatData;
    actions: AgentChatActions;
    /** `window` on the board, `fullscreen` on phones. */
    variant: 'window' | 'fullscreen';
    /** Compact layout: Enter adds a line, the button sends. */
    compact: boolean;
    /** Attached to the header, e.g. the window's drag handle. */
    headerAttach?: Attachment<HTMLElement> | undefined;
    leading?: Snippet;
    trailing?: Snippet;
  }

  let { chat, actions, variant, compact, headerAttach, leading, trailing }: Props = $props();

  const agent = $derived(chat.agent);
  const groups = $derived(
    groupTranscript({ entries: chat.entries, delta: chat.delta, outbox: chat.outbox }),
  );
  const attention = $derived(
    agent.status === 'awaiting_permission' || hasPendingPermission(chat.entries),
  );
  const busy = $derived(isBusy(agent.status));
  const live = $derived.by(() => {
    if (agent.status === 'queued') return { text: 'Queued', busy: true };
    if (agent.status === 'awaiting_permission') {
      return { text: 'Waiting for approval', busy: false };
    }
    if (agent.status === 'running' && chat.delta?.kind !== 'text') {
      return { text: 'Thinking…', busy: true };
    }
    return null;
  });
</script>

<div
  class="chat {variant}"
  {@attach whenVisible(actions.onLoad)}
  tabindex="-1"
  {@attach escape(() => {
    if (busy) actions.onStop();
  }, variant === 'fullscreen')}
>
  <ChatHeader
    {agent}
    accounts={chat.accounts}
    warnReread={hasTurns(chat.entries)}
    {attention}
    {variant}
    attach={headerAttach}
    {leading}
    {trailing}
    onConfigure={actions.onConfigure}
  />
  <Transcript
    {groups}
    running={busy}
    {live}
    loading={!chat.loaded}
    variant="chat"
    agentTitle={chat.agentTitle}
    sentChip={chat.sentChip}
    onOpenItem={actions.onOpenItem}
    onRetry={(id: MessageId) => {
      actions.onRetry(id);
    }}
    onDecide={(requestId: PermissionRequestId, decision: 'allow' | 'deny') => {
      actions.onDecide(requestId, decision);
    }}
  />
  <div class="footer" data-pan-ignore>
    {#if chat.error}
      <div class="error" role="alert">
        <span class="error-text">{chat.error}</span>
        <IconButton icon={X} label="Dismiss" size="sm" onclick={actions.onDismissError} />
      </div>
    {/if}
    <Composer
      running={busy}
      {compact}
      draft={chat.draft}
      attachments={chat.attachments}
      onDraft={actions.onDraft}
      onSend={actions.onSend}
      onStop={actions.onStop}
      onDetach={actions.onDetach}
      onOpenItem={actions.onOpenItem}
    />
    <div class="meta">
      <ModelEffortPicker
        model={agent.model}
        effort={agent.effort}
        models={chat.models}
        warnReread={hasTurns(chat.entries)}
        onChange={(patch: Partial<AgentConfigFields>) => {
          actions.onConfigure(patch);
        }}
      />
      <UsageBadge
        lastActivityAt={agent.lastActivityAt}
        usage={agent.usage}
        context={agent.context}
      />
    </div>
  </div>
</div>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    /* Focusable only so Escape reaches the chat after a click anywhere in it. */
    outline: none;
  }

  .footer {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex: none;
    padding: 0 var(--space-3) var(--space-2);
  }

  .fullscreen .footer {
    padding: var(--space-2) var(--space-3) calc(var(--space-1) + var(--keyboard-safe-bottom, 0px));
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  /* The pickers' menus line up with this row on small screens. */
  .meta {
    position: relative;
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    margin-top: calc(-1 * var(--space-1));
  }

  .error {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0 0 0 var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-danger-soft);
    color: var(--color-danger);
    font-size: var(--text-xs);
  }

  .error-text {
    flex: 1;
    min-width: 0;
  }
</style>
