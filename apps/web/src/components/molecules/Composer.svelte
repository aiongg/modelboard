<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import CircleStop from '@lucide/svelte/icons/circle-stop';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import { MESSAGE_TEXT_MAX, type ItemId, type SlashCommand } from '@modelboard/shared';
  import { tick, untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { chipPictures } from '../../lib/core/lightbox.ts';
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

  interface Props {
    /** A turn is running: offers Stop; new messages run after it. */
    running: boolean;
    /** Compact layout, as on phones: Enter adds a line, a button sends, controls are touch-sized. */
    compact: boolean;
    /** The unsent text; the owner keeps it, so it survives reloads. */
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

  let field = $state<HTMLTextAreaElement>();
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
  const query = $derived(focused && !dismissed ? slashQuery(draft, caret) : null);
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

  /** Grows with the text; CSS caps it at about eight lines, then it scrolls. */
  function fit() {
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }

  $effect(() => {
    // The draft also changes from outside: sending, or the same chat typed in elsewhere.
    if (field && field.value !== draft) {
      field.value = draft;
      untrack(readCaret);
    }
    fit();
  });

  // Lines rewrap when the field's width changes: a resized window or a new UI scale.
  // A focused field that loses height (the keyboard opening on a short screen) keeps its bottom
  // line in view, which is where the caret is while typing.
  $effect(() => {
    if (!field) return;
    let width = field.clientWidth;
    let height = field.clientHeight;
    const observer = new ResizeObserver(() => {
      if (!field) return;
      if (field.clientHeight < height && document.activeElement === field) {
        field.scrollTop += height - field.clientHeight;
      }
      height = field.clientHeight;
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      fit();
    });
    observer.observe(field);
    return () => {
      observer.disconnect();
    };
  });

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

  function onKeydown(event: KeyboardEvent) {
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
    if (listKey(event)) {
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
    <textarea
      bind:this={field}
      class="field"
      data-primary-field
      rows="1"
      maxlength={MESSAGE_TEXT_MAX}
      placeholder={placeholder ?? (running ? 'Queue a message' : 'Message the agent')}
      aria-label="Message"
      enterkeyhint={enterSends ? 'send' : 'enter'}
      aria-autocomplete="list"
      aria-controls={listed ? listId : undefined}
      aria-activedescendant={listed ? `${listId}-${selected}` : undefined}
      onkeydown={onKeydown}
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
      }}
      onblur={() => {
        focused = false;
      }}
      oninput={(event) => {
        dismissed = false;
        readCaret();
        onDraft(event.currentTarget.value);
      }}></textarea>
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
        <button
          type="button"
          class="save-todo"
          title={enterSends ? 'Save as to-do (Ctrl+Shift+Enter)' : undefined}
          disabled={draft.trim() === '' || uploading}
          onpointerdown={(event: PointerEvent) => {
            event.preventDefault();
          }}
          onclick={saveTodo}
        >
          Save as to-do
        </button>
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

  .field {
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

  .save-todo {
    min-height: var(--control-size-sm);
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    cursor: pointer;
  }

  .save-todo:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .save-todo:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .bar.touch .save-todo {
    min-height: 48px;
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
