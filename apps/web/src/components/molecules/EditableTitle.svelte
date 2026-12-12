<script lang="ts">
  import { AGENT_TITLE_MAX } from '@modelboard/shared';
  import { focusOnMount } from '../../lib/actions/focus.ts';

  interface Props {
    title: string;
    /** Called with the trimmed new title when it changed and is not empty. */
    onRename: (title: string) => void;
  }

  let { title, onRename }: Props = $props();

  let editing = $state(false);
  let draft = $state('');
  /** The title when editing began; it can change meanwhile, which is not a rename. */
  let original = '';

  function start() {
    original = title;
    draft = title;
    editing = true;
  }

  function finish(save: boolean) {
    if (!editing) return;
    editing = false;
    const next = draft.trim();
    if (save && next !== '' && next !== original) onRename(next);
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  }
</script>

{#if editing}
  <input
    class="input"
    data-drag-ignore
    data-title-editor
    type="text"
    aria-label="Agent title"
    maxlength={AGENT_TITLE_MAX}
    bind:value={draft}
    onkeydown={onKeydown}
    onblur={() => {
      finish(true);
    }}
    oncancel={() => {
      finish(false);
    }}
    {@attach focusOnMount}
    {@attach (node: HTMLInputElement) => {
      node.select();
    }}
  />
{:else}
  <button type="button" class="title" title="Rename" data-window-title onclick={start}>
    {title}
  </button>
{/if}

<style>
  .title,
  .input {
    min-width: 0;
    max-width: 100%;
    height: 28px;
    min-height: var(--touch-min, 0px);
    padding: 0 var(--space-1);
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .title {
    overflow: hidden;
    border: 0;
    background: transparent;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: text;
  }

  .title:hover {
    background: var(--color-surface-hover);
  }

  .input {
    flex: 1;
    width: 100%;
    border: 1px solid var(--color-focus);
    background: var(--color-surface);
    outline: none;
  }
</style>
