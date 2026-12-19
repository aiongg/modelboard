<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import PanelTop from '@lucide/svelte/icons/panel-top';
  import Pin from '@lucide/svelte/icons/pin';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { NOTE_COLORS, type NoteColor } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { opensField } from '../../lib/actions/keyboard.ts';
  import { sourceOffsetAtPoint } from '../../lib/actions/noteCaret.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import type { NoteCaret } from '../atoms/noteEditor.ts';
  import { quoteSourceAttr } from '../../lib/actions/quoteSelection.ts';
  import type { MenuRow, RailNoteView } from '../types.ts';
  import NoteEditor from './NoteEditor.svelte';
  import NoteMarkdown from './NoteMarkdown.svelte';
  import { preloadNoteEditor } from './noteEditorLoader.ts';
  import OverflowMenu from './OverflowMenu.svelte';

  /**
   * One of a task's notes as a sticky note in its colour: the title, who changed it last and
   * when, a menu (colour, pin, show on the chat, open large, delete), and its Markdown, edited
   * in place with the note editor unless it is locked. Long notes show 15 lines until opened.
   */
  interface Props {
    note: RailNoteView;
    /** Opens in the editor, e.g. a note just added. */
    editing?: boolean;
    /** Shown whole, without the 15-line preview: the large view. */
    large?: boolean;
    /** Briefly highlighted, e.g. after the chat's strip led here. */
    flash?: boolean;
    /** Small screens: the menu opens as a sheet. */
    compact?: boolean;
    onTextChange: (text: string) => void;
    /** The editor closed: what was typed goes now. */
    onTextCommit: () => void;
    /** Shows the whole note (true) or its preview (false). */
    onFull?: ((full: boolean) => void) | undefined;
    onColor: (color: NoteColor) => void;
    onPin: (pinned: boolean) => void;
    onChat: (shown: boolean) => void;
    /** Absent: no "Open large" in the menu. */
    onOpenLarge?: (() => void) | undefined;
    /** Absent: the note can't be deleted here (the brief). */
    onDelete?: (() => void) | undefined;
    /** The large view's close button; absent: none. */
    onClose?: (() => void) | undefined;
  }

  let {
    note,
    editing: startEditing = false,
    large = false,
    flash = false,
    compact = false,
    onTextChange,
    onTextCommit,
    onFull,
    onColor,
    onPin,
    onChat,
    onOpenLarge,
    onDelete,
    onClose,
  }: Props = $props();

  let editing = $state(untrack(() => startEditing && !note.locked));
  /** The rendered note is taller than its preview. */
  let tall = $state(false);
  let caret = $state<NoteCaret>('end');
  let body = $state<HTMLElement>();

  const parts = $derived(splitNoteTitle(note.text));
  const title = $derived(parts.title ?? (note.brief ? 'Brief' : 'Note'));
  const clamped = $derived(!large && !note.full);

  /** Lines in the preview; the style's `max-height` says the same. */
  const PREVIEW_LINES = 15;

  preloadNoteEditor();

  function edit(at: NoteCaret) {
    if (note.locked) return;
    caret = at;
    editing = true;
    // Focus inside this input event, or mobile browsers won't open the keyboard.
    flushSync();
  }

  function stopEditing() {
    if (!editing) return;
    editing = false;
    onTextCommit();
  }

  /** Whether the content is taller than the preview, as it grows or the width changes. */
  const measure: Attachment<HTMLElement> = (clip) => {
    const check = () => {
      const content = clip.firstElementChild;
      if (!content) return;
      const style = getComputedStyle(clip);
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
      tall = content.getBoundingClientRect().height > PREVIEW_LINES * line + 1;
    };
    const observer = new ResizeObserver(check);
    if (clip.firstElementChild) observer.observe(clip.firstElementChild);
    check();
    return () => {
      observer.disconnect();
    };
  };

  function onBodyClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    // Selecting text to copy it is not a request to edit.
    if (window.getSelection()?.isCollapsed === false) return;
    const offset = body
      ? sourceOffsetAtPoint(
          body,
          event.clientX,
          event.clientY,
          note.text,
          note.text.length - parts.body.length,
        )
      : null;
    edit(offset === null ? 'end' : { offset, clientY: event.clientY });
  }

  function onBodyKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
    event.preventDefault();
    edit('end');
  }

  const menuRows = $derived.by((): MenuRow[] => {
    const rows: MenuRow[] = [
      note.pinned
        ? {
            id: 'pin',
            label: 'Unpin',
            icon: PinOff,
            onSelect: () => {
              onPin(false);
            },
          }
        : {
            id: 'pin',
            label: 'Pin',
            icon: Pin,
            onSelect: () => {
              onPin(true);
            },
          },
      {
        id: 'chat',
        label: note.onChat ? 'Hide from the chat' : 'Show on the chat',
        icon: PanelTop,
        onSelect: () => {
          onChat(!note.onChat);
        },
      },
    ];
    if (onOpenLarge)
      rows.push({ id: 'large', label: 'Open large', icon: Maximize2, onSelect: onOpenLarge });
    if (onDelete) rows.push({ id: 'delete', label: 'Delete', icon: Trash2, onSelect: onDelete });
    return rows;
  });
</script>

{#snippet swatches(close: () => void)}
  <div class="swatches" role="group" aria-label="Note colour">
    {#each NOTE_COLORS as option (option)}
      <button
        type="button"
        class="swatch"
        style:background="var(--note-{option})"
        aria-label={option}
        aria-pressed={option === note.color}
        onclick={() => {
          close();
          if (option !== note.color) onColor(option);
        }}
      ></button>
    {/each}
  </div>
{/snippet}

{#snippet rendered()}
  <div
    class="clip"
    class:clamped
    class:fade={clamped && tall}
    data-quote-source={quoteSourceAttr({ kind: 'resource', id: note.id, title })}
    {@attach measure}
  >
    <NoteMarkdown source={parts.body} empty={note.text === ''} />
  </div>
{/snippet}

<section
  class="sticky"
  class:editing
  class:large
  class:flash
  style:--note-bg="var(--note-{note.color})"
  data-note={note.id}
>
  <div class="head">
    <div class="label">
      <span class="title">{title}</span>
      <span class="by">{editing ? 'editing' : `${note.who} · ${note.when}`}</span>
    </div>
    <span class="tools">
      {#if editing}
        <IconButton icon={Check} label="Done" size="sm" onclick={stopEditing} />
      {:else}
        <OverflowMenu
          label="Note menu"
          icon={Ellipsis}
          rows={menuRows}
          header={swatches}
          sheet={compact}
          width="240px"
        />
      {/if}
      {#if onClose}
        <IconButton icon={X} label="Close note" size="sm" onclick={onClose} />
      {/if}
    </span>
  </div>
  {#if editing}
    <div class="editor">
      <NoteEditor
        text={note.text}
        {caret}
        {onTextChange}
        onBlur={stopEditing}
        onEscape={stopEditing}
      />
    </div>
  {:else if note.locked}
    <div class="body locked">
      {@render rendered()}
    </div>
  {:else}
    <div
      bind:this={body}
      class="body"
      role="button"
      tabindex="0"
      aria-label="Edit {title}"
      onclick={onBodyClick}
      onkeydown={onBodyKeydown}
      {@attach opensField(() => {
        edit('end');
      })}
    >
      {@render rendered()}
    </div>
  {/if}
  {#if !editing && !large && tall}
    <div class="foot">
      <button
        type="button"
        class="more"
        onclick={() => {
          onFull?.(!note.full);
        }}
      >
        {note.full ? 'Show less' : 'Show all'}
      </button>
      {#if note.items > 0}
        <span class="count">{note.items} {note.items === 1 ? 'item' : 'items'}</span>
      {/if}
    </div>
  {/if}
</section>

<style>
  .sticky {
    border-radius: var(--radius-md);
    background: var(--note-bg, var(--note-yellow));
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    transition: box-shadow var(--duration-medium) var(--ease-out);
    scroll-margin-top: var(--space-3);
  }

  /* A white note on a white panel needs an edge. */
  .sticky:not(.large) {
    border: 1px solid var(--note-grip);
  }

  .sticky.editing {
    box-shadow:
      0 0 0 2px var(--color-accent),
      var(--shadow-note);
  }

  .sticky.flash {
    animation: flash 1.4s var(--ease-out);
  }

  @keyframes flash {
    0%,
    40% {
      box-shadow:
        0 0 0 3px var(--color-accent),
        var(--shadow-note);
    }
  }

  .sticky.large {
    display: flex;
    flex-direction: column;
    min-height: 100%;
    border-radius: 0;
    box-shadow: none;
  }

  .head {
    --label-pad: 6px;
    --title-lh: 1.3;
    display: flex;
    flex: none;
    align-items: flex-start;
    gap: var(--space-2);
    min-height: 38px;
    padding: 0 var(--space-1) 0 var(--space-3);
    border-bottom: 1px solid var(--note-grip-hover);
  }

  .label {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: var(--label-pad) 0;
  }

  .title {
    font-weight: 600;
    line-height: var(--title-lh);
    overflow-wrap: anywhere;
  }

  .by {
    font-size: var(--text-sm);
    line-height: 1.3;
    opacity: 0.65;
  }

  /* A band as tall as the title's first line: the buttons centre on it however many lines the
     title wraps to, even where touch targets make them taller than the band. */
  .tools {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: calc(2 * var(--label-pad) + var(--title-lh) * 1em);
  }

  .tools :global(.icon-button) {
    color: inherit;
    opacity: 0.65;
  }

  .tools :global(.icon-button:hover) {
    background: var(--note-grip-hover);
    opacity: 1;
  }

  .body {
    padding: var(--space-2) var(--space-3) var(--space-3);
    font-size: var(--text-chat);
    cursor: text;
  }

  .large .body {
    flex: 1;
    padding: var(--space-4) var(--space-5);
  }

  .body.locked {
    cursor: auto;
  }

  .clamped {
    max-height: 15lh;
    overflow: hidden;
  }

  .clamped.fade {
    mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent);
  }

  .body:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-3) var(--space-2);
    font-size: var(--text-sm);
  }

  .more {
    padding: var(--space-1) 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .count {
    opacity: 0.65;
  }

  .editor {
    display: flex;
    flex-direction: column;
    min-height: 160px;
    font-size: var(--text-chat);
    --note-editor-padding: var(--space-2) var(--space-3) var(--space-3);
  }

  .swatches {
    display: flex;
    gap: var(--space-2);
    padding: var(--space-2);
  }

  .swatch {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--color-border-strong);
    border-radius: 50%;
    cursor: pointer;
  }

  .swatch[aria-pressed='true'] {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
</style>
