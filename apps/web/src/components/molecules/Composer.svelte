<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import BookmarkPlus from '@lucide/svelte/icons/bookmark-plus';
  import CircleStop from '@lucide/svelte/icons/circle-stop';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import { MESSAGE_TEXT_MAX, type ItemId, type SlashCommand } from '@modelboard/shared';
  import { tick, untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { chipPictures } from '../../lib/core/lightbox.ts';
  import {
    insertQuote,
    parseDraft,
    removeQuote,
    serializeDraft,
    type DraftCaret,
    type Quote,
  } from '../../lib/core/quotes.ts';
  import {
    completeCommand,
    isCommand,
    matchCommands,
    slashQuery,
  } from '../../lib/core/slashCommands.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';
  import type { ItemChipView } from '../types.ts';
  import AttachmentChip from './AttachmentChip.svelte';
  import CommandList from './CommandList.svelte';
  import QuoteBlock from './QuoteBlock.svelte';

  interface Props {
    /** A turn is running: offers Stop; new messages run after it. */
    running: boolean;
    /** Compact layout, as on phones: Enter adds a line, a button sends, controls are touch-sized. */
    compact: boolean;
    /**
     * The unsent text; the owner keeps it, so it survives reloads. Quotes are Markdown blocks in
     * it (`lib/core/quotes.ts`), shown as quote blocks between text parts.
     */
    draft: string;
    /** Board items that go with the message; part of the draft. */
    attachments: readonly ItemChipView[];
    onDraft: (text: string) => void;
    /**
     * Sends the text, which may be empty when items are attached, with the attachments. False:
     * not sent, so the draft stays.
     */
    onSend: (text: string) => boolean;
    /**
     * Offers "Save as to-do" beside Send (Ctrl/Cmd+Shift+Enter): keeps the text without sending
     * it. False: not saved, so the draft stays.
     */
    onSaveTodo?: ((text: string) => boolean) | undefined;
    onStop: () => void;
    onDetach: (itemId: ItemId) => void;
    onOpenItem: (itemId: ItemId) => void;
    /** Files chosen, pasted or dropped, to attach; without it the composer takes none. */
    onAttachFiles?: ((files: readonly File[]) => void) | undefined;
    onRetryUpload?: ((itemId: ItemId) => void) | undefined;
    /** Slash commands to complete from; empty until they are known. */
    commands: readonly SlashCommand[];
    /** A command is being typed: fetch the list. */
    onNeedCommands: () => void;
    /** Controls in the row under the field, after the paperclip, e.g. the model picker. */
    toolbar?: Snippet | undefined;
    /** Replaces the default placeholder. */
    placeholder?: string | undefined;
  }

  let {
    running,
    compact,
    draft,
    attachments,
    onDraft,
    onSend,
    onSaveTodo,
    onStop,
    onDetach,
    onOpenItem,
    onAttachFiles,
    onRetryUpload,
    commands,
    onNeedCommands,
    toolbar,
    placeholder,
  }: Props = $props();

  const coarse = new MediaQuery('(pointer: coarse)', false);
  const enterSends = $derived(!compact && !coarse.current);

  /** One text field per part of the draft: the text before, between and after its quotes. */
  const parsed = $derived(parseDraft(draft));
  const solo = $derived(parsed.quotes.length === 0);
  const fields = $state<(HTMLTextAreaElement | null | undefined)[]>([]);
  /** The first part's field: the whole draft while it has no quotes, where commands complete. */
  const field = $derived(fields[0] ?? undefined);
  let parts = $state<HTMLElement>();
  let picker = $state<HTMLInputElement>();
  let dropping = $state(false);

  /** A message goes only once the files it shows are on the server. */
  const uploading = $derived(attachments.some((chip) => chip.upload !== undefined));
  const pictures = $derived(chipPictures(attachments));
  const canSend = $derived((draft.trim() !== '' || attachments.length > 0) && !uploading);

  const hasFiles = (event: DragEvent): boolean =>
    onAttachFiles !== undefined && (event.dataTransfer?.types.includes('Files') ?? false);

  function attach(files: FileList | null | undefined) {
    if (onAttachFiles && files && files.length > 0) onAttachFiles([...files]);
  }

  let focused = $state(false);
  let caret = $state(0);
  /** Closed with Escape or a press elsewhere, until the text changes. */
  let dismissed = $state(false);
  /** The row the user moved to, for the query it was chosen under. */
  let choice = $state<{ query: string; index: number } | null>(null);

  const listId = $props.id();
  const query = $derived(focused && !dismissed && solo ? slashQuery(draft, caret) : null);
  const matches = $derived(query === null ? [] : matchCommands(commands, query));
  const listed = $derived(matches.length > 0);
  const completing = $derived(query !== null);
  /** A moved selection also makes Enter pick it over a whole command. */
  const moved = $derived(choice !== null && choice.query === query);
  const selected = $derived(moved ? Math.min(choice?.index ?? 0, matches.length - 1) : 0);

  $effect(() => {
    if (completing) untrack(onNeedCommands);
  });

  function readCaret() {
    if (field) caret = field.selectionStart;
  }

  function pick(command: SlashCommand) {
    if (!field) return;
    const completed = completeCommand(draft, command.name);
    field.value = completed.text;
    field.setSelectionRange(completed.caret, completed.caret);
    caret = completed.caret;
    onDraft(completed.text);
    field.focus();
    void tick().then(fit);
  }

  /** True: the key belonged to the command list. */
  function listKey(event: KeyboardEvent): boolean {
    if (!listed || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (event.shiftKey) return false;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      choice = { query: query ?? '', index: (selected + step + matches.length) % matches.length };
      return true;
    }
    if (event.key === 'Escape') {
      dismissed = true;
      return true;
    }
    if (event.shiftKey || (event.key !== 'Enter' && event.key !== 'Tab')) return false;
    if (event.key === 'Enter' && !moved && isCommand(commands, draft)) return false;
    const command = matches[selected];
    if (!command) return false;
    pick(command);
    return true;
  }

  /**
   * Fields grow with their text. Alone, CSS caps the field at about eight lines, then it
   * scrolls; between quotes, the parts' box scrolls instead. Where CSS sizes the field to its
   * text, script stays out: measuring here lays out the whole page, transcript included, on
   * every keystroke.
   */
  const sizedByCss = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

  function fit() {
    if (sizedByCss) return;
    for (const each of fields.slice(0, parsed.texts.length)) {
      if (!each) continue;
      each.style.height = 'auto';
      each.style.height = `${String(each.scrollHeight)}px`;
    }
  }

  $effect(() => {
    // The draft also changes from outside: sending, or the same chat typed in elsewhere.
    const texts = parsed.texts;
    texts.forEach((text, index) => {
      const each = fields[index];
      if (each && each.value !== text) each.value = text;
    });
    untrack(readCaret);
    fit();
  });

  // Lines rewrap when the width changes: a resized window or a new UI scale. A focused field
  // that loses height (the keyboard opening on a short screen) keeps its bottom line in view,
  // which is where the caret is while typing.
  $effect(() => {
    const scroller = solo ? field : parts;
    if (!scroller) return;
    let width = scroller.clientWidth;
    let height = scroller.clientHeight;
    const observer = new ResizeObserver(() => {
      if (scroller.clientHeight < height && scroller.contains(document.activeElement)) {
        scroller.scrollTop += height - scroller.clientHeight;
      }
      height = scroller.clientHeight;
      if (scroller.clientWidth === width) return;
      width = scroller.clientWidth;
      fit();
    });
    observer.observe(scroller);
    return () => {
      observer.disconnect();
    };
  });

  /** The part whose field has the focus; -1 when none has. */
  const focusedPart = (): number =>
    fields.slice(0, parsed.texts.length).findIndex((each) => each === document.activeElement);

  /**
   * The caret as the user last left it in a field; it stays when the focus leaves, since
   * selecting text to quote takes the focus away. A field's own reading turns to 0 while the
   * page's selection is elsewhere.
   */
  let typedAt: DraftCaret | null = null;

  function track(index: number) {
    const target = fields[index];
    if (target) typedAt = { part: index, offset: target.selectionEnd };
  }

  function edit(index: number, value: string) {
    const texts = [...parsed.texts];
    texts[index] = value;
    onDraft(serializeDraft({ texts, quotes: parsed.quotes }));
  }

  /** Puts the caret in a part once the fields show the new draft; `focus` false only moves it. */
  async function placeCaret(at: DraftCaret, focus = true) {
    await tick();
    const target = fields[at.part];
    if (!target) return;
    const text = parsed.texts[at.part] ?? '';
    if (target.value !== text) target.value = text;
    fit();
    typedAt = at;
    if (!focus) return;
    target.focus({ preventScroll: true });
    target.setSelectionRange(at.offset, at.offset);
    target.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Puts a quote where the caret was last left in the composer, or after everything, and the
   * caret on a new line under it. False: the message has no room for it. `focus` false adds it
   * without taking the focus, for quotes made elsewhere on the page.
   */
  export function addQuote(quote: Quote, focus = true): boolean {
    const left = typedAt;
    const at =
      left !== null &&
      left.part < parsed.texts.length &&
      left.offset <= (parsed.texts[left.part] ?? '').length
        ? left
        : null;
    // The message must stay within the limit; a quote that would pass it is cut short.
    let text = quote.text;
    let next = insertQuote(parsed, at, { ...quote, text });
    for (;;) {
      const excess = serializeDraft(next.draft).length - MESSAGE_TEXT_MAX;
      if (excess <= 0) break;
      text = text.slice(0, Math.max(0, text.length - excess)).trimEnd();
      if (text === '') return false;
      next = insertQuote(parsed, at, { ...quote, text });
    }
    onDraft(serializeDraft(next.draft));
    void placeCaret(next.caret, focus);
    return true;
  }

  /** How many quotes the draft holds. */
  export function quoteCount(): number {
    return parsed.quotes.length;
  }

  /** Puts the caret where it was last left, else at the end of the draft. */
  export function focusComposer(): void {
    const left = typedAt;
    const part = left !== null && left.part < parsed.texts.length ? left.part : null;
    const at: DraftCaret =
      part === null
        ? { part: parsed.texts.length - 1, offset: (parsed.texts.at(-1) ?? '').length }
        : { part, offset: Math.min(left?.offset ?? 0, (parsed.texts[part] ?? '').length) };
    void placeCaret(at);
  }

  function dropQuote(index: number, focus = true) {
    const next = removeQuote(parsed, index);
    onDraft(serializeDraft(next.draft));
    void placeCaret(next.caret, focus);
  }

  /** True: the key moved between parts or took out a quote. */
  function partKey(event: KeyboardEvent, index: number): boolean {
    const target = fields[index];
    if (solo || !target || event.isComposing || event.shiftKey) return false;
    // Holding Backspace clears a reply, not the quotes and text above it.
    if (event.repeat && (event.key === 'Backspace' || event.key === 'Delete')) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (target.selectionStart !== target.selectionEnd) return false;
    const at = target.selectionStart;
    const first = !target.value.slice(0, at).includes('\n');
    const last = !target.value.slice(at).includes('\n');
    const before = index > 0;
    const after = index < parsed.quotes.length;
    const toEnd = () =>
      placeCaret({ part: index - 1, offset: (parsed.texts[index - 1] ?? '').length });
    switch (event.key) {
      case 'Backspace':
        if (!before || at !== 0) return false;
        dropQuote(index - 1);
        return true;
      case 'Delete':
        if (!after || at !== target.value.length) return false;
        dropQuote(index);
        return true;
      case 'ArrowUp':
      case 'ArrowLeft':
        if (!before || (event.key === 'ArrowUp' ? !first : at !== 0)) return false;
        void toEnd();
        return true;
      case 'ArrowDown':
      case 'ArrowRight':
        if (!after || (event.key === 'ArrowDown' ? !last : at !== target.value.length))
          return false;
        void placeCaret({ part: index + 1, offset: 0 });
        return true;
      default:
        return false;
    }
  }

  function send() {
    const text = draft.trim();
    if (!canSend) return;
    if (!onSend(text)) return;
    onDraft('');
    void tick().then(fit);
  }

  function saveTodo() {
    const text = draft.trim();
    if (!onSaveTodo || text === '' || uploading) return;
    if (!onSaveTodo(text)) return;
    onDraft('');
    void tick().then(fit);
  }

  function onKeydown(event: KeyboardEvent, index: number) {
    if (
      onSaveTodo &&
      event.key === 'Enter' &&
      event.shiftKey &&
      (event.ctrlKey || event.metaKey) &&
      !event.isComposing
    ) {
      event.preventDefault();
      saveTodo();
      return;
    }
    if (listKey(event) || partKey(event, index)) {
      event.preventDefault();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !enterSends) return;
    event.preventDefault();
    send();
  }
</script>

<svelte:document onselectionchange={readCaret} />

<form
  class="composer"
  class:dropping
  data-pan-ignore
  onsubmit={(event) => {
    event.preventDefault();
    send();
    field?.focus();
  }}
  ondragover={(event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dropping = true;
  }}
  ondragleave={(event) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
      dropping = false;
  }}
  ondrop={(event) => {
    dropping = false;
    if (!hasFiles(event)) return;
    event.preventDefault();
    attach(event.dataTransfer?.files);
  }}
>
  <div class="box">
    {#if attachments.length > 0}
      <ul class="attachments" aria-label="Attached items">
        {#each attachments as chip (chip.itemId)}
          <li>
            <AttachmentChip
              {chip}
              {pictures}
              onOpen={() => {
                onOpenItem(chip.itemId);
              }}
              onRemove={() => {
                onDetach(chip.itemId);
              }}
              onRetry={onRetryUpload &&
                (() => {
                  onRetryUpload(chip.itemId);
                })}
            />
          </li>
        {/each}
      </ul>
    {/if}
    <div class="parts" class:solo bind:this={parts}>
      {#each parsed.texts as text, index (index)}
        {@const quote = parsed.quotes[index]}
        {@const first = index === 0}
        <textarea
          bind:this={fields[index]}
          class="field"
          class:gap={!solo && text === '' && quote !== undefined}
          data-primary-field={index === parsed.texts.length - 1 ? '' : undefined}
          rows="1"
          maxlength={Math.max(text.length, MESSAGE_TEXT_MAX - draft.length + text.length)}
          placeholder={solo
            ? (placeholder ?? (running ? 'Queue a message' : 'Message the agent'))
            : undefined}
          aria-label="Message"
          enterkeyhint={enterSends ? 'send' : 'enter'}
          aria-autocomplete={first ? 'list' : undefined}
          aria-controls={first && listed ? listId : undefined}
          aria-activedescendant={first && listed ? `${listId}-${String(selected)}` : undefined}
          onkeydown={(event) => {
            onKeydown(event, index);
          }}
          onbeforeinput={(event) => {
            // Android keyboards send Backspace as an input event, not as a key.
            const target = event.currentTarget;
            if (
              event.inputType !== 'deleteContentBackward' ||
              index === 0 ||
              target.selectionStart !== 0 ||
              target.selectionEnd !== 0
            ) {
              return;
            }
            event.preventDefault();
            dropQuote(index - 1);
          }}
          onpaste={(event) => {
            // A screenshot pastes as a file alone; rich text may carry an image beside its text.
            const data = event.clipboardData;
            if (!data || data.files.length === 0 || data.types.includes('text/plain')) return;
            if (!onAttachFiles) return;
            event.preventDefault();
            attach(data.files);
          }}
          onfocus={() => {
            focused = true;
            readCaret();
            // The caret lands after the focus event.
            setTimeout(() => {
              track(index);
            });
          }}
          onkeyup={() => {
            track(index);
          }}
          onpointerup={() => {
            track(index);
          }}
          onselect={() => {
            track(index);
          }}
          onblur={() => {
            focused = false;
          }}
          oninput={(event) => {
            dismissed = false;
            readCaret();
            track(index);
            edit(index, event.currentTarget.value);
          }}></textarea>
        {#if quote}
          <QuoteBlock
            source={quote.source}
            text={quote.text}
            onRemove={() => {
              dropQuote(index, focusedPart() !== -1);
            }}
          />
        {/if}
      {/each}
    </div>
    <Popover
      open={listed}
      onClose={() => {
        dismissed = true;
      }}
      label="Commands"
      anchor={field}
      above
      width="100%"
    >
      <CommandList id={listId} commands={matches} {selected} onPick={pick} />
    </Popover>
  </div>
  <div class="bar" class:touch={compact}>
    {#if onAttachFiles}
      <input
        bind:this={picker}
        type="file"
        multiple
        hidden
        onchange={(event) => {
          attach(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
      <IconButton
        icon={Paperclip}
        label="Attach files"
        size="sm"
        onclick={() => {
          picker?.click();
        }}
      />
    {/if}
    {@render toolbar?.()}
    <span class="end">
      {#if onSaveTodo}
        <IconButton
          icon={BookmarkPlus}
          label="Save as to-do"
          title={enterSends ? 'Save as to-do (Ctrl+Shift+Enter)' : 'Save as to-do'}
          size="sm"
          disabled={draft.trim() === '' || uploading}
          onpointerdown={(event: PointerEvent) => {
            event.preventDefault();
          }}
          onclick={saveTodo}
        />
      {/if}
      {#if running}
        <IconButton icon={CircleStop} label="Stop" size="sm" onclick={onStop} />
      {/if}
      {#if !enterSends}
        <IconButton
          icon={ArrowUp}
          label={uploading ? 'Waiting for uploads' : running ? 'Queue message' : 'Send'}
          size="sm"
          variant="primary"
          type="submit"
          disabled={!canSend}
          onpointerdown={(event: PointerEvent) => {
            // Keep the keyboard open on phones: the tap must not blur the text field.
            event.preventDefault();
          }}
        />
      {/if}
    </span>
  </div>
</form>

<style>
  /* Shrinks with its field when the screen is short, e.g. while the on-screen keyboard is up. */
  .composer {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    margin: 0;
  }

  .box {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--space-1);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    transition: border-color var(--duration-fast) var(--ease-out);
  }

  .box:focus-within,
  .composer.dropping .box {
    border-color: var(--color-focus);
  }

  .attachments {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    min-width: 0;
    margin: 0;
    padding: var(--space-1) var(--space-1) 0;
    list-style: none;
  }

  .attachments li {
    min-width: 0;
    max-width: 100%;
  }

  .parts {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  /* With quotes, the parts scroll together and each field is as tall as its text. */
  .parts:not(.solo) {
    max-height: 50dvh;
    padding: var(--space-1) var(--space-1) 0;
    overflow-y: auto;
    scrollbar-width: none;
  }

  .parts:not(.solo) .field {
    min-height: calc(1lh + var(--space-2));
    max-height: none;
    padding: var(--space-1);
    overflow: hidden;
  }

  /* An empty part above a quote is a thin gap until it has the focus. */
  .parts:not(.solo) .field.gap:not(:focus) {
    height: var(--space-2) !important;
    min-height: 0;
    padding-block: 0;
  }

  .field {
    field-sizing: content;
    min-width: 0;
    /* About eight lines, then the field scrolls; down to two when there is no room for more. */
    min-height: calc(2lh + var(--space-2) + var(--space-1));
    max-height: calc(8lh + var(--space-2) + var(--space-1));
    padding: var(--space-2) var(--space-2) var(--space-1);
    border: 0;
    background: transparent;
    line-height: 1.45;
    resize: none;
    outline: none;
    overflow-y: auto;
    scrollbar-width: none;
    user-select: text;
    -webkit-user-select: text;
  }

  .field::-webkit-scrollbar {
    display: none;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    min-height: var(--control-size-sm);
  }

  .bar.touch {
    --touch-min: 48px;
    min-height: var(--touch-min);
    /* The row sits between the box and the footer's edge with equal space on both sides. */
    margin-block: var(--space-1);
  }

  .end {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    margin-left: auto;
  }

  .end :global(.icon-button.primary) {
    position: relative;
    border-radius: var(--radius-pill);
  }

  /* Send keeps the same visible size as the controls beside it; only its tap area is 48px. */
  .bar.touch .end :global(.icon-button.primary) {
    width: 40px;
    height: 40px;
    min-width: 0;
    min-height: 0;
  }

  .bar.touch .end :global(.icon-button.primary)::after {
    content: '';
    position: absolute;
    inset: -4px;
  }

  .end :global(.icon-button.primary:disabled) {
    background: var(--color-accent);
    opacity: 0.35;
  }

  @media (pointer: coarse) {
    .field {
      /* 16px and up keeps iOS from zooming into the field. */
      font-size: var(--text-md);
    }
  }
</style>
