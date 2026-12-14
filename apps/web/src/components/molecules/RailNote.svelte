<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Pencil from '@lucide/svelte/icons/pencil';
  import { flushSync, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { opensField } from '../../lib/actions/keyboard.ts';
  import { sourceOffsetAtPoint } from '../../lib/actions/noteCaret.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { NoteCaret } from '../atoms/noteEditor.ts';
  import type { RailNoteView } from '../types.ts';
  import NoteEditor from './NoteEditor.svelte';
  import NoteMarkdown from './NoteMarkdown.svelte';
  import { preloadNoteEditor } from './noteEditorLoader.ts';

  /**
   * One of a task's notes in the context rail: its title as a fold, who changed it last and
   * when, and its Markdown, edited in place with the note editor unless it is locked.
   */
  interface Props {
    note: RailNoteView;
    /** Opens in the editor, e.g. a note just added. */
    editing?: boolean;
    onTextChange: (text: string) => void;
    /** The editor closed: what was typed goes now. */
    onTextCommit: () => void;
    /** Shows the whole note (true) or its short preview (false). */
    onFull: (full: boolean) => void;
    /** Folds the note to its header line (true) or opens it (false). */
    onFolded: (folded: boolean) => void;
  }

  let {
    note,
    editing: startEditing = false,
    onTextChange,
    onTextCommit,
    onFull,
    onFolded,
  }: Props = $props();

  let editing = $state(untrack(() => startEditing && !note.locked));
  const open = $derived(!note.folded);
  /** The rendered note is taller than its preview. */
  let tall = $state(false);
  let caret = $state<NoteCaret>('end');
  let body = $state<HTMLElement>();

  const parts = $derived(splitNoteTitle(note.text));
  const title = $derived(parts.title ?? (note.brief ? 'Brief' : 'Note'));

  /** Height of the preview, in rem; the style's `max-height` says the same. */
  const PREVIEW_REM = 12;

  preloadNoteEditor();

  function edit(at: NoteCaret) {
    if (note.locked) return;
    caret = at;
    if (!open) onFolded(false);
    editing = true;
    // Focus inside this input event, or mobile browsers won't open the keyboard.
    flushSync();
  }

  function stopEditing() {
    editing = false;
    onTextCommit();
  }

  /** Whether the content is taller than the preview, as it grows or the width changes. */
  const measure: Attachment<HTMLElement> = (clip) => {
    const check = () => {
      const content = clip.firstElementChild;
      if (!content) return;
      const limit = PREVIEW_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
      tall = content.getBoundingClientRect().height > limit + 1;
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
</script>

{#snippet rendered()}
  <div class="clip" class:clamped={!note.full} class:fade={!note.full && tall} {@attach measure}>
    <NoteMarkdown source={parts.body} empty={note.text === ''} />
  </div>
{/snippet}

<section class="note" class:editing>
  <div class="head">
    <button
      type="button"
      class="fold"
      aria-expanded={open}
      onclick={() => {
        onFolded(open);
      }}
    >
      <span class="chevron" class:open><Icon icon={ChevronRight} size={14} /></span>
      <span class="title">{title}</span>
    </button>
    <span class="by">{note.who} · {note.when}</span>
    {#if !editing && !note.locked}
      <IconButton
        icon={Pencil}
        label="Edit note"
        size="sm"
        onclick={() => {
          edit('end');
        }}
      />
    {/if}
  </div>
  {#if open}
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
      {#if tall}
        <button
          type="button"
          class="more"
          onclick={() => {
            onFull(!note.full);
          }}
        >
          {note.full ? 'Show less' : 'Show all'}
        </button>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .note {
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .note.editing {
    border-color: var(--color-accent);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 36px;
    padding: 0 var(--space-1) 0 var(--space-1);
  }

  .fold {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    height: 32px;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .fold:hover {
    background: var(--color-surface-hover);
  }

  .chevron {
    display: flex;
    color: var(--color-ink-muted);
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .title {
    overflow: hidden;
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .by {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .body {
    padding: 0 var(--space-3) var(--space-2) calc(var(--space-3) + 6px);
    font-size: var(--text-chat);
    cursor: text;
  }

  .body.locked {
    cursor: auto;
  }

  .clamped {
    max-height: 12rem;
    overflow: hidden;
  }

  .clamped.fade {
    mask-image: linear-gradient(to bottom, black calc(100% - 3rem), transparent);
  }

  .more {
    display: block;
    margin: 0 var(--space-3) var(--space-2) calc(var(--space-3) + 6px);
    padding: var(--space-1) 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .body:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  .editor {
    display: flex;
    flex-direction: column;
    min-height: 120px;
    font-size: var(--text-chat);
    --note-editor-padding: 0 var(--space-3) var(--space-2) calc(var(--space-3) + 6px);
  }
</style>
