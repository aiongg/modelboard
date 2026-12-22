<script lang="ts">
  import Gauge from '@lucide/svelte/icons/gauge';
  import ForkIcon from '../atoms/ForkIcon.svelte';
  import X from '@lucide/svelte/icons/x';
  import { waitsOnOwner } from '@modelboard/shared';
  import type { Effort, EntryId, MessageId, PermissionRequestId } from '@modelboard/shared';
  import { tick, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import { accountLabel as labelOf } from '../../lib/core/accounts.ts';
  import { modelName } from '../../lib/core/modelLabel.ts';
  import { quotaWarning } from '../../lib/core/quota.ts';
  import { rewindWarning } from '../../lib/core/rewind.ts';
  import type { Quote, QuoteSink } from '../../lib/core/quotes.ts';
  import { groupTranscript, hasTurns } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import { escape } from '../../lib/actions/escape.ts';
  import { isBusy } from '../../lib/core/agentStatus.ts';
  import {
    coldOffer,
    describeOffer,
    handoffBlocked,
    handingOff,
    handoffOffer,
    isClearCommand,
    pickupBlocked,
    sentSinceLastTurn,
  } from '../../lib/core/pickup.ts';
  import BackgroundTasksChip from '../molecules/BackgroundTasksChip.svelte';
  import { backgroundRows } from '../../lib/core/backgroundTasks.ts';
  import Composer from '../molecules/Composer.svelte';
  import PickupOffer from '../molecules/PickupOffer.svelte';
  import QuoteButton from '../molecules/QuoteButton.svelte';
  import PickupWaiting from '../molecules/PickupWaiting.svelte';
  import RewindConfirm from '../molecules/RewindConfirm.svelte';
  import ModelEffortPicker from '../molecules/ModelEffortPicker.svelte';
  import UsageBadge from '../molecules/UsageBadge.svelte';
  import type { AgentChatActions, AgentChatData, TranscriptTaskView } from '../types.ts';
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
    /** False where the page shows its own header, as the task view does. */
    header?: boolean;
    /** A task session's chat: approvals through asks, the context rail. */
    task?: TranscriptTaskView | undefined;
    /** Offers the composer to quotes made elsewhere (a task's panel); returns what takes it back. */
    onQuoteSink?: ((sink: QuoteSink) => () => void) | undefined;
    /** An entry to scroll to and mark, e.g. the message a fork links to. */
    focus?: string | null;
    /** Right above the message box: what the task's sub-tasks wait on. */
    aboveComposer?: Snippet | undefined;
  }

  let {
    chat,
    actions,
    variant,
    compact,
    headerAttach,
    leading,
    trailing,
    header = true,
    task,
    onQuoteSink,
    focus = null,
    aboveComposer,
  }: Props = $props();

  const agent = $derived(chat.agent);
  const groups = $derived(
    groupTranscript({ entries: chat.entries, delta: chat.delta, outbox: chat.outbox }),
  );
  const busy = $derived(isBusy(agent.status));
  const bgRows = $derived(backgroundRows(agent));
  const liveWorkflow = (toolUseId: string) =>
    bgRows.find((row) => row.toolUseId === toolUseId)?.workflow ?? null;
  $effect(() => {
    const target = composer;
    if (!target || !onQuoteSink) return;
    return onQuoteSink({
      add: (quote: Quote) => target.addQuote(quote, false),
      count: () => target.quoteCount(),
      focus: () => {
        target.focusComposer();
      },
    });
  });
  let chatEl = $state<HTMLElement>();
  let transcript = $state<{ revealStep: (toolUseId: string) => Promise<void> }>();
  let footerEl = $state<HTMLElement>();
  let composer = $state<{
    addQuote: (quote: Quote, focus?: boolean) => boolean;
    quoteCount: () => number;
    focusComposer: () => void;
  }>();

  /** Scrolls to a tool step, opening the folded steps that hold it first. */
  const showStep = async (toolUseId: string) => {
    await transcript?.revealStep(toolUseId);
    if (!chatEl) return;
    const sel = (attr: string) => `[${attr}="${CSS.escape(toolUseId)}"]`;
    let step = chatEl.querySelector(sel('data-tool-use-id'));
    if (!step) {
      const fold = [...chatEl.querySelectorAll<HTMLElement>('[data-fold-tool-use-ids]')].find((f) =>
        (f.dataset['foldToolUseIds'] ?? '').split(' ').includes(toolUseId),
      );
      fold?.querySelector<HTMLElement>('button[aria-expanded="false"]')?.click();
      await tick();
      step = chatEl.querySelector(sel('data-tool-use-id'));
    }
    step?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  /** The user asked for a handoff, and it is on its way or its turn waits or runs. */
  const handoffUnderway = $derived(
    handingOff(agent) ||
      (!isBusy(agent.status) &&
        chat.outbox.some((m) => m.handoff === true && m.state !== 'failed')),
  );
  const live = $derived.by(() => {
    if (waitsOnOwner(agent)) {
      return { text: 'Waiting for approval', busy: false };
    }
    if (handoffUnderway && chat.delta?.kind !== 'text') return { text: 'Handing off…', busy: true };
    if (agent.status === 'queued') return { text: 'Queued', busy: true };
    if (agent.status === 'running' && chat.delta?.kind !== 'text') {
      return { text: 'Thinking…', busy: true };
    }
    return null;
  });

  /** How often a chat checks whether it has gone cold. */
  const COLD_CHECK_MS = 30_000;
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, COLD_CHECK_MS);
    return () => {
      clearInterval(timer);
    };
  });

  /** How often a shown chat asks for plan usage; the store asks the server less often. */
  const QUOTA_POLL_MS = 60_000;
  $effect(() => {
    const ask = actions.onNeedQuota;
    const askIfShown = () => {
      if (document.visibilityState === 'visible') ask();
    };
    askIfShown();
    const timer = setInterval(askIfShown, QUOTA_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  });

  const quota = $derived(chat.planUsage(agent.account));
  const accountLabel = $derived(labelOf(chat.accounts, agent.account));
  /** Before the first message: whether the account is near a limit. Never blocks a send. */
  const quotaNote = $derived(
    quota !== null && !hasTurns(chat.entries) && chat.outbox.length === 0
      ? quotaWarning(quota.reading, now)
      : null,
  );

  /**
   * What a send asks about: a cold chat. Null once the user sent a message since the last turn,
   * e.g. with "Send anyway".
   */
  const sendOffer = (at: number) =>
    sentSinceLastTurn(agent.lastActivityAt, chat.entries, chat.outbox)
      ? null
      : coldOffer(agent, chat.coldLimits, at);
  const askOffer = $derived(sendOffer(now));
  /** The row after the transcript also offers a handoff the chat wrote, cold or not. */
  const rowOffer = $derived(
    sentSinceLastTurn(agent.lastActivityAt, chat.entries, chat.outbox)
      ? null
      : (handoffOffer(agent, now) ?? askOffer),
  );
  /** A send waits for the user to choose: a new chat, or this one anyway. */
  let asking = $state(false);
  const askingNow = $derived(asking && askOffer !== null);

  function send(text: string): boolean {
    now = Date.now();
    if (sendOffer(now) !== null && !isClearCommand(text)) {
      asking = true;
      return false;
    }
    asking = false;
    actions.onSend(text);
    return true;
  }

  function sendAnyway() {
    asking = false;
    const text = chat.draft.trim();
    if (text === '' && chat.attachments.length === 0) return;
    actions.onSend(text);
    actions.onDraft('');
  }

  function pickUp() {
    asking = false;
    actions.onPickUp();
  }

  /** A chat that waits on a pickup starts with the old chat's context and the composer's text. */
  function continuePickup() {
    actions.onSend(chat.draft.trim());
    actions.onDraft('');
  }
  const uploading = $derived(chat.attachments.some((chip) => chip.upload !== undefined));

  /** The owner's message a rewind waits on the confirm step for. */
  let rewindTo = $state<EntryId | null>(null);

  function rewind() {
    if (rewindTo !== null) actions.onRewind(rewindTo);
    rewindTo = null;
  }
</script>

<div
  class="chat {variant}"
  bind:this={chatEl}
  {@attach whenVisible(actions.onLoad)}
  tabindex="-1"
  {@attach escape(() => {
    if (busy) actions.onStop();
    return busy;
  }, variant === 'fullscreen')}
>
  {#if header}
    <ChatHeader
      {agent}
      accounts={chat.accounts}
      accountsBlocked={chat.configBlocked}
      planUsage={chat.planUsage}
      onNeedQuota={actions.onNeedQuota}
      activity={chat.activity}
      {variant}
      sheet={compact}
      attach={headerAttach}
      {leading}
      {trailing}
      onConfigure={actions.onConfigure}
    />
  {/if}
  <Transcript
    bind:this={transcript}
    {groups}
    running={busy}
    {live}
    loading={!chat.loaded}
    variant="chat"
    agentTitle={chat.agentTitle}
    modelName={(id: string) => modelName(chat.models, id)}
    sentChip={chat.sentChip}
    writtenChip={chat.writtenChip}
    onOpenItem={actions.onOpenItem}
    linkFile={actions.linkFile}
    onOpenFile={actions.onOpenFile}
    imageUrl={chat.imageUrl}
    onRetry={(id: MessageId) => {
      actions.onRetry(id);
    }}
    onDiscard={(id: MessageId) => {
      actions.onDiscard(id);
    }}
    loadStepEntries={actions.loadStepEntries}
    {liveWorkflow}
    onDecide={(requestId: PermissionRequestId, decision: 'allow' | 'deny') => {
      actions.onDecide(requestId, decision);
    }}
    questions={{
      draft: chat.questionDraft,
      onDraft: actions.onQuestionDraft,
      onAnswer: actions.onAnswerQuestion,
    }}
    onFork={(entryId: EntryId) => {
      actions.onFork(entryId);
    }}
    onRewind={(entryId: EntryId) => {
      rewindTo = entryId;
    }}
    {focus}
    quoteName={chat.quoteName}
    header={chat.forkedFrom ? forkLine : undefined}
    footer={rowOffer && !askingNow ? offerRow : undefined}
    empty={agent.pendingPickup && !agent.pendingPickup.fork ? waiting : undefined}
    {task}
  />
  {#snippet forkLine()}
    {#if chat.forkedFrom}
      <p class="fork-line">
        <Icon icon={ForkIcon} size={14} />
        <span>
          Forked from
          <button type="button" class="link" onclick={actions.onOpenForkedFrom}>
            {chat.forkedFrom.title}
          </button>
        </span>
      </p>
    {/if}
  {/snippet}
  {#snippet waiting()}
    {#if agent.pendingPickup}
      {@const from = agent.pendingPickup.itemId}
      <PickupWaiting
        title={agent.pendingPickup.title}
        onOpenFrom={from
          ? () => {
              actions.onOpenItem(from);
            }
          : undefined}
        onContinue={continuePickup}
        disabled={uploading}
      />
    {/if}
  {/snippet}
  {#snippet offerRow()}
    {#if rowOffer}
      <PickupOffer reason={rowOffer.reason} detail={describeOffer(rowOffer)} onPickUp={pickUp} />
    {/if}
  {/snippet}
  <QuoteButton
    root={chatEl}
    floor={footerEl}
    onQuote={(quote: Quote) => {
      composer?.addQuote(quote);
    }}
  />
  <div class="footer" data-pan-ignore bind:this={footerEl}>
    {#if chat.error}
      <div class="error" role="alert">
        <span class="error-text">{chat.error}</span>
        <IconButton icon={X} label="Dismiss" size="sm" onclick={actions.onDismissError} />
      </div>
    {/if}
    {#if quotaNote}
      <p class="quota-note" role="status">
        <Icon icon={Gauge} size={14} />
        <span>{accountLabel ? `Account ${accountLabel}: ` : ''}{quotaNote}</span>
      </p>
    {/if}
    {#if askingNow && askOffer}
      <PickupOffer
        reason={askOffer.reason}
        detail={describeOffer(askOffer)}
        onPickUp={pickUp}
        onSendAnyway={sendAnyway}
        onDismiss={() => {
          asking = false;
        }}
      />
    {/if}
    <BackgroundTasksChip rows={bgRows} onOpenStep={showStep} />
    {@render aboveComposer?.()}
    <Composer
      bind:this={composer}
      running={busy}
      {compact}
      draft={chat.draft}
      attachments={chat.attachments}
      onDraft={actions.onDraft}
      onSend={send}
      onStop={actions.onStop}
      onDetach={actions.onDetach}
      onOpenItem={actions.onOpenItem}
      onAttachFiles={actions.onAttachFiles}
      onRetryUpload={actions.onRetryUpload}
      commands={chat.commands}
      onNeedCommands={actions.onNeedCommands}
      {toolbar}
    />
  </div>
</div>

{#if rewindTo !== null}
  <RewindConfirm
    lines={rewindWarning(agent)}
    onConfirm={rewind}
    onCancel={() => {
      rewindTo = null;
    }}
  />
{/if}

{#snippet toolbar()}
  <ModelEffortPicker
    model={chat.run.shown.model}
    effort={chat.run.shown.effort}
    models={chat.models}
    blocked={chat.configBlocked}
    resetTo={chat.run.resetTo}
    onChange={(patch: { model?: string; effort?: Effort }) => {
      actions.onChooseRun({ ...chat.run.shown, ...patch });
    }}
  />
  <UsageBadge
    lastActivityAt={agent.lastActivityAt}
    usage={agent.usage}
    context={agent.context}
    {quota}
    {accountLabel}
    handOffBlocked={handoffBlocked(agent, chat.outbox)}
    onHandOff={actions.onHandOff}
    pickUpBlocked={pickupBlocked(agent, chat.outbox)}
    onPickUp={pickUp}
  />
{/snippet}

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

  .fork-line {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-align: center;
    overflow-wrap: anywhere;
  }

  .fork-line .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-ink);
    font-size: inherit;
    font-weight: var(--weight-medium);
    text-decoration: underline;
    cursor: pointer;
  }

  @media (pointer: coarse) {
    .fork-line .link {
      min-height: 48px;
    }
  }

  .footer {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex: 0 1 auto;
    min-height: 0;
    padding: 0 var(--space-3) var(--space-2);
  }

  .fullscreen .footer {
    padding: var(--space-2) var(--space-3) var(--keyboard-safe-bottom, 0px);
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .quota-note {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-warning-soft);
    color: var(--color-warning);
    font-size: var(--text-xs);
    line-height: 1.4;
  }

  .quota-note :global(svg) {
    flex: none;
    margin-top: 1px;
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
