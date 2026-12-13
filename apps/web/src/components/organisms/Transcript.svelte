<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark';
  import type {
    AgentEntry,
    AgentId,
    AskAnswer,
    AskId,
    ItemId,
    MessageId,
    PermissionRequestId,
  } from '@modelboard/shared';
  import { firstLine } from '../../lib/core/protocolLines.ts';
  import type { Snippet } from 'svelte';
  import type { FileRef } from '../../lib/core/fileRefs.ts';
  import type { WrittenItem } from '../../lib/core/boardWrites.ts';
  import { messageSender } from '../../lib/core/transcript.ts';
  import type { AttachedItem, TranscriptGroup } from '../../lib/core/transcript.ts';
  import type { ItemChipView, TranscriptTaskView } from '../types.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import AskCard from '../molecules/AskCard.svelte';
  import AssistantText from '../molecules/AssistantText.svelte';
  import ItemChip from '../molecules/ItemChip.svelte';
  import LiveStatus from '../molecules/LiveStatus.svelte';
  import MessageBubble from '../molecules/MessageBubble.svelte';
  import PermissionCard from '../molecules/PermissionCard.svelte';
  import ProtocolNotice from '../molecules/ProtocolNotice.svelte';
  import StepsFold from '../molecules/StepsFold.svelte';

  interface Props {
    groups: readonly TranscriptGroup[];
    /** The agent's turn is running, so calls without results are in progress. */
    running: boolean;
    /** "Thinking…", "Queued", "Waiting for approval", or null. */
    live: { text: string; busy: boolean } | null;
    /** The transcript has not been fetched yet. */
    loading: boolean;
    /** `preview`: the last few groups, bottom-aligned, no scrolling or controls. */
    variant: 'chat' | 'preview';
    agentTitle: (id: AgentId) => string | null;
    sentChip: (attached: AttachedItem) => ItemChipView;
    writtenChip: (written: WrittenItem) => ItemChipView;
    onOpenItem?: (itemId: ItemId) => void;
    /** Makes file names in the assistant's text links. */
    linkFile?: (text: string) => FileRef | null;
    onOpenFile?: (ref: FileRef) => void;
    onRetry?: (messageId: MessageId) => void;
    /** Loads a sub-agent run's entries; without it a sub-agent call has no expansion. */
    loadStepEntries?: (toolUseId: string) => Promise<readonly AgentEntry[]>;
    onDecide?: (requestId: PermissionRequestId, decision: 'allow' | 'deny') => void;
    /** Shown after the last message in a chat, e.g. an offer to pick up in a new chat. */
    footer?: Snippet | undefined;
    /** Shown while the chat has nothing to show, also before it loads: the pickup it waits on. */
    empty?: Snippet | undefined;
    /** A task session's chat: asks to answer inline, protocol lines, the context rail. */
    task?: TranscriptTaskView | undefined;
  }

  let {
    groups,
    running,
    live,
    loading,
    variant,
    agentTitle,
    sentChip,
    writtenChip,
    onOpenItem,
    linkFile,
    onOpenFile,
    onRetry,
    loadStepEntries,
    onDecide,
    footer,
    empty,
    task,
  }: Props = $props();

  /** Groups a preview shows. */
  const PREVIEW_GROUPS = 6;
  /** Pixels from the bottom that still count as "at the bottom". */
  const STICK_SLOP = 32;

  let scroller = $state<HTMLElement>();
  let content = $state<HTMLElement>();
  /** Follow new content; false once the user scrolls up. */
  let stuck = $state(true);
  let unseen = $state(false);
  let seenCount = 0;
  let seenSize = 0;

  const shown = $derived(variant === 'preview' ? groups.slice(-PREVIEW_GROUPS) : groups);
  /** Messages waiting for the current turn go below the live status row. */
  const waitingFrom = $derived.by(() => {
    let i = shown.length;
    while (i > 0) {
      const group = shown[i - 1];
      if (group?.kind !== 'user' || group.delivery === 'delivered') break;
      i -= 1;
    }
    return i;
  });

  function toBottom() {
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
  }

  /** Scrolled up: the first entry in view and how far below the top of the view it starts. */
  let reading: { readonly entry: HTMLElement; readonly offset: number } | null = null;

  function findReading() {
    reading = null;
    if (!scroller || !content || stuck) return;
    const top = scroller.scrollTop;
    const entries = [...content.children].filter((child) => child instanceof HTMLElement);
    // Entries are stacked in order: the first one whose bottom is below the top of the view.
    let low = 0;
    let high = entries.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      const entry = entries[mid];
      if (entry && entry.offsetTop + entry.offsetHeight <= top) low = mid + 1;
      else high = mid;
    }
    const entry = entries[low];
    if (entry) reading = { entry, offset: entry.offsetTop - top };
  }

  /** The size of the view the last time the content was positioned in it. */
  let laidOut = '';
  const viewSize = (view: HTMLElement) => `${view.clientWidth}x${view.clientHeight}`;

  function onScroll() {
    if (!scroller) return;
    // The view changed size and the observer has yet to put the content back: this scroll comes
    // from the rewrap, not the user.
    if (laidOut !== '' && laidOut !== viewSize(scroller)) return;
    const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    stuck = gap <= STICK_SLOP;
    if (stuck) unseen = false;
    findReading();
  }

  // Content grows as text streams, folds open and markdown lays out: keep the bottom in view.
  // When the text rewraps (a resized window, a new UI scale), a pinned chat stays at the bottom
  // and a scrolled one keeps the entry being read where it was.
  $effect(() => {
    if (variant !== 'chat' || !content || !scroller) return;
    const observer = new ResizeObserver(() => {
      if (scroller) laidOut = viewSize(scroller);
      if (stuck) toBottom();
      else if (scroller && reading?.entry.isConnected) {
        scroller.scrollTop = reading.entry.offsetTop - reading.offset;
      }
    });
    observer.observe(content);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
    };
  });

  $effect(() => {
    const count = groups.length;
    const last = groups.at(-1);
    const size = last?.kind === 'text' ? last.text.length : 0;
    // A message just sent from here: show it, wherever the user had scrolled.
    if (count > seenCount && last?.kind === 'user' && last.delivery === 'sending') {
      stuck = true;
      unseen = false;
    }
    if (stuck) toBottom();
    else if (count > seenCount || size > seenSize) unseen = true;
    seenCount = count;
    seenSize = size;
  });

  function jump() {
    stuck = true;
    unseen = false;
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
  }

  const fromAgent = (group: TranscriptGroup & { kind: 'user' }): string | null =>
    messageSender(group.source, agentTitle);

  const ASK_SEEN_PX = 64;

  /** Open asks in the transcript, none of which is in view: the bar above the composer offers them. */
  let hiddenAsks = $state<readonly HTMLElement[]>([]);

  function findHiddenAsks() {
    if (!scroller || !content || variant !== 'chat') return;
    const view = scroller.getBoundingClientRect();
    const open = [...content.querySelectorAll<HTMLElement>('[data-open-ask]')];
    const seen = open.some((el) => {
      const box = el.getBoundingClientRect();
      // Seen once enough of it shows to read the question.
      const shown = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top);
      return shown >= Math.min(ASK_SEEN_PX, box.height);
    });
    const next = seen ? [] : open;
    if (next.length !== hiddenAsks.length || next.some((el, i) => el !== hiddenAsks[i])) {
      hiddenAsks = next;
    }
  }

  $effect(() => {
    if (!task || groups.length === 0) return;
    // After the groups render.
    const frame = requestAnimationFrame(findHiddenAsks);
    return () => {
      cancelAnimationFrame(frame);
    };
  });

  function showAsk() {
    hiddenAsks[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  const answer = (id: AskId) => (value: AskAnswer) => {
    task?.onAnswer(id, value);
  };
</script>

{#snippet item(group: TranscriptGroup)}
  {#if group.kind === 'user' && group.packet}
    <details class="notice packet">
      <summary>{task?.packetLine ?? 'Task packet'}</summary>
      <p class="instruction">{group.text}</p>
    </details>
  {:else if group.kind === 'user' && group.line && group.line.kind !== 'ask'}
    <ProtocolNotice line={group.line} pending={false} {task} onOpenInRail={task?.onOpenInRail} />
  {:else if group.kind === 'protocol'}
    {#if group.line.kind === 'ask'}
      {@const ask = group.line.askId && task ? task.ask(group.line.askId) : null}
      {#if ask && task}
        <AskCard
          {ask}
          onDraft={(text: string) => {
            task.onAskDraft(ask.id, text);
          }}
          onAnswer={answer(ask.id)}
        />
      {:else}
        <p class="notice">Asked · {firstLine(group.line.text)}</p>
      {/if}
    {:else}
      <ProtocolNotice
        line={group.line}
        pending={group.pending}
        {task}
        onOpenInRail={task?.onOpenInRail}
      />
    {/if}
  {:else if group.kind === 'user' && group.handoff}
    {@const label = group.handoff === 'manual' ? 'Handoff request' : 'Automatic handoff request'}
    <div class="notice handoff">
      {#if group.text === ''}
        <span>{label}</span>
      {:else}
        <details>
          <summary>{label}</summary>
          <p class="instruction">{group.text}</p>
        </details>
      {/if}
      {#if group.delivery === 'queued'}
        <span>Queued · runs after this turn</span>
      {:else if group.delivery === 'sending'}
        <span>Sending…</span>
      {:else if group.delivery === 'failed'}
        <span class="failed">
          Not sent
          {#if onRetry && variant === 'chat'}
            · <button
              type="button"
              class="retry"
              onclick={() => {
                onRetry(group.id as MessageId);
              }}
            >
              Retry
            </button>
          {/if}
        </span>
      {/if}
    </div>
  {:else if group.kind === 'user'}
    <MessageBubble
      text={group.text}
      attachments={group.attachments.map(sentChip)}
      onOpenItem={onOpenItem && variant === 'chat'
        ? (chip: ItemChipView) => {
            onOpenItem(chip.itemId);
          }
        : undefined}
      fromAgent={fromAgent(group)}
      pickedUpFrom={group.pickedUpFrom?.title ?? null}
      onOpenPickedUp={onOpenItem && variant === 'chat' && group.pickedUpFrom?.itemId
        ? () => {
            const from = group.pickedUpFrom?.itemId;
            if (from) onOpenItem(from);
          }
        : undefined}
      delivery={group.delivery}
      onRetry={onRetry && variant === 'chat'
        ? () => {
            onRetry(group.id as MessageId);
          }
        : undefined}
    />
  {:else if group.kind === 'text'}
    <AssistantText text={group.text} streaming={group.streaming} {linkFile} {onOpenFile} />
  {:else if group.kind === 'steps'}
    <StepsFold
      label={group.label}
      steps={group.steps}
      pending={group.pending}
      failed={group.failed}
      {running}
      {loadStepEntries}
      onOpenStep={task?.onOpenStep}
    />
  {:else if group.kind === 'written'}
    <ul class="written" aria-label="Board items this turn wrote">
      {#each group.items.map(writtenChip) as chip (chip.itemId)}
        <li>
          <ItemChip
            {chip}
            onOpen={onOpenItem && variant === 'chat'
              ? () => {
                  onOpenItem(chip.itemId);
                }
              : undefined}
          />
        </li>
      {/each}
    </ul>
  {:else if group.kind === 'permission' && task?.asksFor(group.request.requestId)}
    {@const id = group.request.requestId as string as AskId}
    <div data-open-ask>
      <PermissionCard
        toolName={group.request.toolName}
        input={group.request.input}
        title={group.request.title}
        reason={group.request.reason}
        decision={group.request.decision}
        onDecide={(decision: 'allow' | 'deny') => {
          task.onAnswer(id, { optionId: decision, text: '' });
        }}
      />
    </div>
  {:else if group.kind === 'permission'}
    <PermissionCard
      toolName={group.request.toolName}
      input={group.request.input}
      title={group.request.title}
      reason={group.request.reason}
      decision={group.request.decision}
      onDecide={(decision: 'allow' | 'deny') => {
        onDecide?.(group.request.requestId, decision);
      }}
    />
  {:else}
    <p class="notice" class:error={group.tone === 'error'}>{group.text}</p>
  {/if}
{/snippet}

<div class="transcript {variant}">
  <div
    class="scroller"
    bind:this={scroller}
    onscroll={() => {
      onScroll();
      if (task) findHiddenAsks();
    }}
    data-scroll-region={variant === 'chat' ? '' : undefined}
    data-pan-ignore={variant === 'chat' ? '' : undefined}
  >
    <div class="content" bind:this={content}>
      {#if empty && groups.length === 0 && !live}
        {@render empty()}
      {:else if loading && groups.length === 0}
        <div class="placeholder"><Spinner size={16} label="Loading the chat" /></div>
      {:else if groups.length === 0 && !live}
        <p class="placeholder empty">Send a message to start.</p>
      {/if}
      {#each shown.slice(0, waitingFrom) as group (group.id)}
        {@render item(group)}
      {/each}
      {#if live}
        <LiveStatus text={live.text} busy={live.busy} />
      {/if}
      {#each shown.slice(waitingFrom) as group (group.id)}
        {@render item(group)}
      {/each}
      {#if footer && variant === 'chat'}
        {@render footer()}
      {/if}
    </div>
  </div>
  {#if unseen && variant === 'chat'}
    <button type="button" class="pill" class:raised={hiddenAsks.length > 0} onclick={jump}>
      <Icon icon={ArrowDown} size={14} />
      New messages
    </button>
  {/if}
  {#if hiddenAsks.length > 0 && variant === 'chat'}
    <button type="button" class="asks" onclick={showAsk}>
      <Icon icon={MessageCircleQuestion} size={14} />
      {hiddenAsks.length === 1 ? '1 question for you' : `${hiddenAsks.length} questions for you`}
    </button>
  {/if}
</div>

<style>
  .transcript {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  /* Positioned, so entries' offsets are measured within it. */
  .scroller {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    user-select: text;
    -webkit-user-select: text;
  }

  .preview .scroller {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    overflow: hidden;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .content {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-3) var(--space-4);
    font-size: var(--text-chat);
  }

  .placeholder {
    display: grid;
    place-items: center;
    min-height: 120px;
    margin: 0;
    color: var(--color-ink-muted);
  }

  .empty {
    font-size: var(--text-sm);
  }

  .notice {
    /* Short notices sit centred; long ones wrap as a left-aligned block. */
    width: fit-content;
    max-width: 100%;
    margin: 0 auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .written {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    max-width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .written li {
    min-width: 0;
    max-width: 100%;
  }

  .handoff {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
  }

  .handoff summary {
    cursor: pointer;
  }

  .handoff .failed {
    color: var(--color-danger);
  }

  .retry {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .instruction {
    margin: var(--space-1) 0 0;
  }

  .notice.error {
    width: auto;
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  .pill {
    position: absolute;
    bottom: var(--space-2);
    left: 50%;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    height: 28px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
    color: var(--color-ink);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    translate: -50% 0;
    cursor: pointer;
    animation: rise var(--duration-medium) var(--ease-out);
  }

  .pill.raised {
    bottom: calc(var(--space-2) + 40px);
  }

  .asks {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    margin: 0 var(--space-3) var(--space-2);
    padding: var(--space-2) var(--space-3);
    border: 1px solid color-mix(in srgb, var(--color-accent) 45%, transparent);
    border-radius: var(--radius-md);
    background: var(--color-accent-soft);
    color: var(--color-ink);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-align: left;
    cursor: pointer;
  }

  .asks :global(svg) {
    color: var(--color-accent);
  }

  .packet summary {
    cursor: pointer;
  }

  .packet .instruction {
    max-height: 320px;
    overflow: auto;
  }

  @keyframes rise {
    from {
      opacity: 0;
      translate: -50% 6px;
    }
  }
</style>
