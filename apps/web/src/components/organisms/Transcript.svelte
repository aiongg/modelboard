<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import type {
    AgentEntry,
    AgentId,
    AskId,
    EntryId,
    ItemId,
    MessageId,
    PermissionRequestId,
    QuestionAnswers,
    WorkflowProgress,
  } from '@modelboard/shared';
  import { tick, untrack, type Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { FileRef } from '../../lib/core/fileRefs.ts';
  import { canFork } from '../../lib/core/fork.ts';
  import { canRewind } from '../../lib/core/rewind.ts';
  import { entryTime } from '../../lib/core/history.ts';
  import { configChangeLine } from '../../lib/core/modelLabel.ts';
  import type { WrittenItem } from '../../lib/core/boardWrites.ts';
  import type { QuoteSource } from '../../lib/core/quotes.ts';
  import { keepUnchangedGroups } from '../../lib/core/sameGroups.ts';
  import {
    groupWithStep,
    limitAfterGrowth,
    limitShowing,
    WINDOW_GROUPS,
    WINDOW_STEP,
    windowStart,
  } from '../../lib/core/transcriptWindow.ts';
  import { messageSender } from '../../lib/core/transcript.ts';
  import type {
    AttachedItem,
    PermissionRequestEntry,
    TranscriptGroup,
  } from '../../lib/core/transcript.ts';
  import { askQuestions, type AskQuestion } from '../../lib/core/askQuestions.ts';
  import type { ItemChipView, TranscriptQuestions, TranscriptTaskView } from '../types.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import AssistantText from '../molecules/AssistantText.svelte';
  import type { LightboxImage } from '../../lib/core/lightbox.ts';
  import { isImagePath } from '../../lib/core/thumbnails.ts';
  import ImageLightbox from '../molecules/ImageLightbox.svelte';
  import ItemChip from '../molecules/ItemChip.svelte';
  import LiveStatus from '../molecules/LiveStatus.svelte';
  import MessageBubble from '../molecules/MessageBubble.svelte';
  import PermissionCard from '../molecules/PermissionCard.svelte';
  import QuestionCard from '../molecules/QuestionCard.svelte';
  import ReceivedMessage from '../molecules/ReceivedMessage.svelte';
  import StepsFold from '../molecules/StepsFold.svelte';
  import TaskBrief from '../molecules/TaskBrief.svelte';
  import WorkflowCard from '../molecules/WorkflowCard.svelte';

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
    /** A model's name for the lines about model changes; the id without it. */
    modelName?: ((id: string) => string) | undefined;
    sentChip: (attached: AttachedItem) => ItemChipView;
    writtenChip: (written: WrittenItem) => ItemChipView | null;
    onOpenItem?: (itemId: ItemId) => void;
    /** Makes file names in the assistant's text links. */
    linkFile?: (text: string) => FileRef | null;
    onOpenFile?: (ref: FileRef) => void;
    /** The URL of a project file, for the picture a Read of an image file shows. */
    imageUrl?: ((path: string) => string) | undefined;
    onRetry?: (messageId: MessageId) => void;
    /** Takes back a handoff request that failed to send. */
    onDiscard?: (messageId: MessageId) => void;
    /** Opens a new chat with the conversation before one of the owner's messages. */
    onFork?: (entryId: EntryId) => void;
    /** Asks to rewind the chat to one of the owner's messages that Claude's session file holds. */
    onRewind?: (entryId: EntryId) => void;
    /**
     * An entry, or a permission request by its request id, to scroll to and mark for a moment,
     * once the transcript holds it.
     */
    focus?: string | null;
    /** Shown first, above the conversation, also while it is empty. */
    header?: Snippet | undefined;
    /** Loads a sub-agent run's entries; without it a sub-agent call has no expansion. */
    loadStepEntries?: (toolUseId: string) => Promise<readonly AgentEntry[]>;
    /** A running workflow's agents, by the tool call that started it; null when not running. */
    liveWorkflow?: ((toolUseId: string) => WorkflowProgress | null) | undefined;
    onDecide?: (requestId: PermissionRequestId, decision: 'allow' | 'deny') => void;
    /** Answering `AskUserQuestion` requests; without it a pending one shows as a plain request. */
    questions?: TranscriptQuestions | undefined;
    /** Shown after the last message in a chat, e.g. an offer to pick up in a new chat. */
    footer?: Snippet | undefined;
    /** Shown while the chat has nothing to show, also before it loads: the pickup it waits on. */
    empty?: Snippet | undefined;
    /** A task session's chat: approvals through asks, the context rail. */
    task?: TranscriptTaskView | undefined;
    /** The agent's name in quotes of its replies; without it, no text is marked quotable. */
    quoteName?: string | undefined;
  }

  let {
    groups: rebuilt,
    running,
    live,
    loading,
    variant,
    agentTitle,
    modelName = (id: string) => id,
    sentChip,
    writtenChip,
    onOpenItem,
    linkFile,
    onOpenFile,
    imageUrl,
    onRetry,
    onDiscard,
    onFork,
    onRewind,
    focus = null,
    header,
    loadStepEntries,
    liveWorkflow,
    onDecide,
    questions,
    footer,
    empty,
    task,
    quoteName,
  }: Props = $props();

  let kept: readonly TranscriptGroup[] = [];
  /** The groups, with those that did not change since the last rebuild kept as they were. */
  const groups = $derived.by(() => (kept = keepUnchangedGroups(kept, rebuilt)));

  const quotable = $derived(quoteName !== undefined && variant === 'chat');

  /** The source a quote of the owner's message names (who: null), or of the agent's reply. */
  const quoteSource = (id: string, at: string, who: string | null): QuoteSource | null =>
    quotable ? { kind: 'message', entryId: id, who, at: entryTime(at) } : null;

  /**
   * The questions of an `AskUserQuestion` request, shown as a question card; null shows the
   * plain request (also a pending one where the transcript cannot answer it).
   */
  const questionsOf = (request: PermissionRequestEntry): AskQuestion[] | null =>
    request.toolName === 'AskUserQuestion' && (questions || request.decision !== 'pending')
      ? askQuestions(request.input)
      : null;

  /** How long an entry scrolled to stays marked. */
  const FLASH_MS = 2000;

  /** Groups a preview shows. */
  const PREVIEW_GROUPS = 6;
  /** Pixels from the bottom that still count as "at the bottom". */
  const STICK_SLOP = 32;

  let scroller = $state<HTMLElement>();
  let content = $state<HTMLElement>();
  /** Follow new content; false once the user scrolls up. */
  let stuck = $state(true);
  let unseen = $state(false);

  /** The turn's images shown over the whole screen, from the one at `index`; null: none. */
  let enlarged = $state<{ images: readonly LightboxImage[]; index: number } | null>(null);
  /** Picture URLs that failed to load: their resources show as chips. */
  const broken = new SvelteSet<string>();
  const showsImage = (chip: ItemChipView): chip is ItemChipView & { image: string } =>
    chip.image !== undefined && !broken.has(chip.image);
  /** The picture a call shows: the image file a Read opened, when the project holds it. */
  const toolImage = (name: string, input: unknown): string | null => {
    if (name !== 'Read' || !linkFile || !imageUrl || typeof input !== 'object' || input === null) {
      return null;
    }
    const target = (input as { file_path?: unknown }).file_path;
    const ref = typeof target === 'string' ? linkFile(target) : null;
    return ref && isImagePath(ref.path) ? imageUrl(ref.path) : null;
  };
  let seenCount = 0;
  let seenSize = 0;

  const shown = $derived(variant === 'preview' ? groups.slice(-PREVIEW_GROUPS) : groups);
  /** How many of the last groups a chat renders; older ones are added as the user scrolls up. */
  let limit = $state(WINDOW_GROUPS);
  const start = $derived(variant === 'chat' ? windowStart(shown.length, limit) : 0);
  /** Messages waiting for the current turn go below the live status row. */
  const waitingFrom = $derived.by(() => {
    let i = shown.length;
    while (i > 0) {
      const group = shown[i - 1];
      if (group?.kind !== 'user' && group?.kind !== 'received') break;
      if (group.delivery === 'delivered') break;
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
    showOlderNearTop();
  }

  /** Within this many view heights of the top, older groups are added. */
  const NEAR_TOP_VIEWS = 1.5;
  let growing = false;

  /**
   * Adds older groups while the view is near the top of those shown, keeping the entry being
   * read where it was. Also runs as the content changes size, for a window too short to scroll.
   */
  function showOlderNearTop() {
    if (variant !== 'chat' || growing || start === 0 || !scroller) return;
    if (scroller.scrollTop > scroller.clientHeight * NEAR_TOP_VIEWS) return;
    growing = true;
    limit += WINDOW_STEP;
    void tick().then(() => {
      growing = false;
      if (scroller && !stuck && reading?.entry.isConnected) {
        scroller.scrollTop = reading.entry.offsetTop - reading.offset;
      }
      showOlderNearTop();
    });
  }

  /** Renders the group holding tool call `toolUseId`, if the window leaves it out. */
  export function revealStep(toolUseId: string): Promise<void> {
    const index = groupWithStep(shown, toolUseId);
    if (index >= 0 && index < start) limit = limitShowing(shown.length, limit, index);
    return tick();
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
      showOlderNearTop();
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
    if (seenCount > 0) {
      const added = count - seenCount;
      untrack(() => {
        limit = limitAfterGrowth(limit, added, stuck);
      });
    }
    seenCount = count;
    seenSize = size;
  });

  /** The focus already scrolled to, so a growing transcript does not scroll back to it. */
  let focused: string | null = null;
  /** The entry marked after scrolling to it. */
  let flash = $state<string | null>(null);

  $effect(() => {
    const id = focus;
    if (id === null || id === focused || variant !== 'chat') return;
    const index = groups.findIndex(
      (g) => g.id === id || (g.kind === 'permission' && g.request.requestId === id),
    );
    const found = groups[index];
    if (!found) return;
    focused = id;
    flash = found.id;
    untrack(() => {
      if (index < start) limit = limitShowing(groups.length, limit, index);
    });
    void tick().then(() => {
      const target = content?.querySelector('[data-highlighted]');
      if (!(target instanceof HTMLElement) || !scroller) return;
      stuck = false;
      unseen = false;
      scroller.scrollTop =
        target.offsetTop - Math.max(0, (scroller.clientHeight - target.offsetHeight) / 2);
      findReading();
      setTimeout(() => {
        if (flash === found.id) flash = null;
      }, FLASH_MS);
    });
  });

  function jump() {
    stuck = true;
    unseen = false;
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
  }

  const fromAgent = (group: TranscriptGroup & { kind: 'user' }): string | null =>
    messageSender(group.source, agentTitle);

  const receivedFrom = (group: TranscriptGroup & { kind: 'received' }): string =>
    group.from ?? messageSender(group.source, agentTitle) ?? 'another agent';
</script>

{#snippet item(group: TranscriptGroup)}
  {#if group.kind === 'user' && group.packet}
    {#if group.packet.text !== ''}
      <TaskBrief text={group.packet.text} from={group.packet.from} {linkFile} {onOpenFile} />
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
      {:else if group.delivery === 'next_step'}
        <span>Sent · read at the agent's next step</span>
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
          {#if onDiscard && variant === 'chat'}
            · <button
              type="button"
              class="retry"
              onclick={() => {
                onDiscard(group.id as MessageId);
              }}
            >
              Discard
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
      onFork={onFork && variant === 'chat' && canFork(group)
        ? () => {
            onFork(group.id as EntryId);
          }
        : undefined}
      onRewind={onRewind && variant === 'chat' && canRewind(group)
        ? () => {
            onRewind(group.id as EntryId);
          }
        : undefined}
      highlighted={flash === group.id}
      quoteSource={quoteSource(group.id, group.at, null)}
    />
  {:else if group.kind === 'received'}
    <ReceivedMessage
      text={group.text}
      ownerQuote={group.ownerQuote}
      from={receivedFrom(group)}
      at={group.at}
      delivery={group.delivery}
      {linkFile}
      {onOpenFile}
    />
  {:else if group.kind === 'text'}
    <AssistantText
      text={group.text}
      streaming={group.streaming}
      {linkFile}
      {onOpenFile}
      quoteSource={group.at === null ? null : quoteSource(group.id, group.at, quoteName ?? null)}
    />
  {:else if group.kind === 'steps'}
    <StepsFold
      label={group.label}
      steps={group.steps}
      pending={group.pending}
      failed={group.failed}
      {running}
      {loadStepEntries}
      onOpenStep={task?.onOpenStep}
      {toolImage}
      {liveWorkflow}
    />
  {:else if group.kind === 'workflow'}
    <WorkflowCard
      step={group.step}
      {running}
      {loadStepEntries}
      onOpenStep={task?.onOpenStep}
      {toolImage}
      {liveWorkflow}
    />
  {:else if group.kind === 'written'}
    {@const chips = group.items.flatMap((written) => writtenChip(written) ?? [])}
    {@const images = chips.filter(showsImage)}
    {@const others = chips.filter((chip) => !showsImage(chip))}
    {#if images.length > 0}
      <ul class="written images" aria-label="Images this turn added">
        {#each images as chip, index (chip.itemId)}
          <li>
            <button
              type="button"
              class="thumb"
              title={chip.title}
              onclick={() => {
                enlarged = {
                  images: images.map(({ image, title }) => ({ url: image, title })),
                  index,
                };
              }}
            >
              <img
                src={chip.image}
                alt={chip.title}
                loading="lazy"
                onerror={() => {
                  broken.add(chip.image);
                }}
              />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if others.length > 0}
      <ul class="written" aria-label="Resources this turn added">
        {#each others as chip (chip.itemId)}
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
    {/if}
  {:else if group.kind === 'permission' && questionsOf(group.request) !== null}
    {@const { requestId, decision } = group.request}
    <QuestionCard
      questions={questionsOf(group.request) ?? []}
      {decision}
      answers={group.request.answers}
      draft={questions?.draft(requestId) ?? ''}
      onDraft={(draft: string) => {
        questions?.onDraft(requestId, draft);
      }}
      onAnswer={(answers: QuestionAnswers) => {
        questions?.onAnswer(requestId, answers);
      }}
      onDismiss={() => {
        onDecide?.(requestId, 'deny');
      }}
    />
  {:else if group.kind === 'permission'}
    <PermissionCard
      toolName={group.request.toolName}
      input={group.request.input}
      title={group.request.title}
      reason={group.request.reason}
      decision={group.request.decision}
      onDecide={(decision: 'allow' | 'deny') => {
        // An open approval ask stands for the request: answering it decides the request.
        const { requestId } = group.request;
        if (task?.asksFor(requestId)) {
          task.onAnswer(requestId as string as AskId, { optionId: decision, text: '' });
        } else {
          onDecide?.(requestId, decision);
        }
      }}
    />
  {:else if group.kind === 'config'}
    <p class="notice">
      {configChangeLine(group.change, modelName)}{#if entryTime(group.at) !== ''}
        · {entryTime(group.at)}{/if}
    </p>
  {:else}
    <p class="notice" class:error={group.tone === 'error'}>{group.text}</p>
  {/if}
{/snippet}

<ImageLightbox
  images={enlarged?.images ?? []}
  index={enlarged?.index ?? null}
  onClose={() => {
    enlarged = null;
  }}
/>

<div class="transcript {variant}">
  <div
    class="scroller"
    bind:this={scroller}
    onscroll={onScroll}
    data-scroll-region={variant === 'chat' ? '' : undefined}
    data-pan-ignore={variant === 'chat' ? '' : undefined}
  >
    <div class="content" bind:this={content}>
      {#if header && variant === 'chat' && start === 0}
        {@render header()}
      {/if}
      {#if empty && groups.length === 0 && !live}
        {@render empty()}
      {:else if loading && groups.length === 0}
        <div class="placeholder"><Spinner size={16} label="Loading the chat" /></div>
      {:else if groups.length === 0 && !live}
        <p class="placeholder empty">Send a message to start.</p>
      {/if}
      {#each shown.slice(start, Math.max(start, waitingFrom)) as group (group.id)}
        {@render item(group)}
      {/each}
      {#if live}
        <LiveStatus text={live.text} busy={live.busy} />
      {/if}
      {#each shown.slice(Math.max(start, waitingFrom)) as group (group.id)}
        {@render item(group)}
      {/each}
      {#if footer && variant === 'chat'}
        {@render footer()}
      {/if}
    </div>
  </div>
  {#if unseen && variant === 'chat'}
    <button type="button" class="pill" onclick={jump}>
      <Icon icon={ArrowDown} size={14} />
      New messages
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

  .images {
    gap: var(--space-2);
  }

  .thumb {
    display: block;
    width: 72px;
    height: 72px;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-hover);
    cursor: zoom-in;
  }

  .thumb:hover {
    border-color: var(--color-border-strong);
  }

  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  @media (pointer: coarse) {
    /* Chips stay small to look at; their press area reaches 48 px. */
    .written:not(.images) {
      row-gap: var(--space-4);
      --item-chip-target: 48px;
    }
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

  @keyframes rise {
    from {
      opacity: 0;
      translate: -50% 6px;
    }
  }
</style>
