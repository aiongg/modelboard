<script lang="ts">
  import { NOTE_TEXT_MAX } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { editAt } from '../../lib/actions/focus.ts';
  import type { NoteCaret, NoteEditor } from '../atoms/noteEditor.ts';
  import { loadedNoteEditor, preloadNoteEditor } from './noteEditorLoader.ts';

  interface Props {
    text: string;
    /** Where the caret goes when the editor opens. */
    caret: NoteCaret;
    onTextChange: (text: string) => void;
    /** Focus left the editor. */
    onBlur: () => void;
    onEscape: () => void;
  }

  let { text, caret, onTextChange, onBlur, onEscape }: Props = $props();

  const PLACEHOLDER = 'Type something…';

  // Decided once: the live editor if it has loaded, otherwise a textarea for this edit.
  const editorModule = loadedNoteEditor();
  if (!editorModule) preloadNoteEditor();

  let editor = $state.raw<NoteEditor | null>(null);

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onEscape();
  }

  // Runs while mounting, so inside the input event that opened the editor.
  const live = (node: HTMLElement) => {
    if (!editorModule) return;
    const created = untrack(() =>
      editorModule.createNoteEditor(node, {
        text,
        caret,
        placeholder: PLACEHOLDER,
        onChange: (next) => {
          onTextChange(next);
        },
        onBlur: () => {
          onBlur();
        },
      }),
    );
    editor = created;
    node.addEventListener('keydown', onKeydown);
    return () => {
      node.removeEventListener('keydown', onKeydown);
      created.destroy();
      editor = null;
    };
  };

  // Text changed elsewhere (an agent's edit); the editor's own edits come back unchanged.
  $effect(() => {
    editor?.setText(text);
  });

  const fallbackOffset = untrack(() => (caret === 'end' ? null : caret.offset));
</script>

{#if editorModule}
  <div class="note-text" data-note-editor data-pan-ignore data-drag-ignore {@attach live}></div>
{:else}
  <textarea
    class="note-text plain"
    data-note-editor
    data-pan-ignore
    data-drag-ignore
    data-primary-field
    aria-label="Note text"
    placeholder={PLACEHOLDER}
    maxlength={NOTE_TEXT_MAX}
    spellcheck="true"
    bind:value={() => text, onTextChange}
    onblur={onBlur}
    onkeydown={onKeydown}
    {@attach editAt(fallbackOffset)}></textarea>
{/if}

<style>
  .note-text {
    flex: 1;
    min-height: 0;
  }

  .plain {
    width: 100%;
    padding: var(--note-editor-padding, var(--space-4) 20px);
    border: 0;
    background: transparent;
    color: inherit;
    font-size: var(--text-md);
    line-height: 1.6;
    resize: none;
    outline: none;
  }

  .plain::placeholder {
    color: currentColor;
    opacity: 0.4;
  }
</style>
