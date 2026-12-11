<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import X from '@lucide/svelte/icons/x';
  import { tildify, type ListDirsResponse } from '@modelboard/shared';
  import { focusOnMount } from '../../lib/actions/focus.ts';
  import {
    breadcrumbs,
    folderInputText,
    matchEntries,
    splitPathInput,
  } from '../../lib/core/folderPath.ts';
  import { errorMessage } from '../../lib/ports/errors.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import type { MachineChoice } from '../types.ts';

  interface Props {
    open: boolean;
    /** The computers a folder can be opened on; the choice shows only when there are several. */
    machines?: readonly MachineChoice[];
    /** Id of the chosen one; `listDirs`, `createDir` and `homeDir` are about it. */
    machine?: string;
    onMachine?: (id: string) => void;
    homeDir: string;
    /** Lists the folders in `path` (absolute or `~…`); rejects when it can't be listed. */
    listDirs: (path?: string) => Promise<ListDirsResponse>;
    /** Creates folder `name` in `parent` and resolves to its path. */
    createDir: (parent: string, name: string) => Promise<string>;
    /** Opens the folder as a workspace; the picker closes once it resolves. */
    onOpen: (path: string) => Promise<void>;
    onClose: () => void;
  }

  let {
    open,
    machines = [],
    machine = '',
    onMachine,
    homeDir,
    listDirs,
    createDir,
    onOpen,
    onClose,
  }: Props = $props();

  const TYPE_AHEAD_MS = 150;

  let listing = $state<ListDirsResponse | null>(null);
  let input = $state('');
  let highlight = $state(0);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let opening = $state(false);
  let newFolder = $state<string | null>(null);
  let inputElement = $state<HTMLInputElement>();
  let request = 0;

  const typed = $derived(splitPathInput(input, homeDir));
  /** The typed folder is the one listed, so the partial name filters its entries. */
  const typedHere = $derived(listing !== null && typed.dir === listing.path);
  const entries = $derived(
    listing ? (typedHere ? matchEntries(listing.entries, typed.partial) : listing.entries) : [],
  );
  const exact = $derived(
    typedHere && typed.partial !== ''
      ? listing?.entries.find((e) => e.name === typed.partial)
      : undefined,
  );
  /** What "Open" opens: an exactly typed sub-folder, else the listed folder. */
  const target = $derived(
    exact?.path ?? (typedHere && typed.partial === '' ? (listing?.path ?? null) : null),
  );
  const crumbs = $derived(listing && homeDir ? breadcrumbs(listing.path, homeDir) : []);

  // Starts at the home folder, again when another machine is chosen.
  const start = $derived({ machine, homeDir });
  $effect(() => {
    if (open) void browse(start.homeDir || undefined);
    else reset();
  });

  // Type-ahead: list the folder the input points at, without touching what was typed.
  $effect(() => {
    const dir = typed.dir;
    if (!open || dir === null || dir === listing?.path) return;
    const timer = setTimeout(() => {
      void load(dir);
    }, TYPE_AHEAD_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  function reset() {
    listing = null;
    input = '';
    error = null;
    newFolder = null;
    opening = false;
  }

  async function load(path: string | undefined): Promise<boolean> {
    const id = ++request;
    loading = true;
    try {
      const result = await listDirs(path);
      if (id !== request) return false;
      listing = result;
      highlight = 0;
      error = null;
      return true;
    } catch (e) {
      if (id === request) error = errorMessage(e);
      return false;
    } finally {
      if (id === request) loading = false;
    }
  }

  /** Shows `path` and puts it in the input, ready for a sub-folder name. */
  async function browse(path: string | undefined) {
    if ((await load(path)) && listing) {
      input = folderInputText(listing.path, homeDir);
      inputElement?.focus();
    }
  }

  async function openTarget(path: string | null) {
    if (!path || opening) return;
    opening = true;
    try {
      await onOpen(path);
    } catch (e) {
      error = errorMessage(e);
    } finally {
      opening = false;
    }
  }

  async function submitNewFolder() {
    const name = newFolder?.trim();
    if (!name || !listing) return;
    try {
      const path = await createDir(listing.path, name);
      newFolder = null;
      await browse(path);
    } catch (e) {
      error = errorMessage(e);
    }
  }

  function onInputKeydown(event: KeyboardEvent) {
    const entry = entries[highlight];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (entries.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight = (highlight + step + entries.length) % entries.length;
    } else if (event.key === 'Tab' && !event.shiftKey && entry && typed.partial !== '') {
      event.preventDefault();
      void browse(entry.path);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey || typed.partial === '') void openTarget(target);
      else if (entry) void browse(entry.path);
    }
  }

  function onNewFolderKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      void submitNewFolder();
    } else if (event.key === 'Escape') {
      // Leave the dialog open; only the new-folder row closes.
      event.preventDefault();
      newFolder = null;
    }
  }
</script>

<Dialog {open} {onClose} label="Open folder">
  <header class="header">
    <h2 class="title">Open folder</h2>
    <IconButton icon={X} label="Close" size="sm" onclick={onClose} />
  </header>

  {#if machines.length > 1}
    <div class="machines" role="radiogroup" aria-label="Computer">
      {#each machines as choice (choice.id)}
        <button
          type="button"
          role="radio"
          class="machine"
          aria-checked={choice.id === machine}
          disabled={!choice.online}
          onclick={() => onMachine?.(choice.id)}
        >
          {choice.name}{choice.online ? '' : ' (offline)'}
        </button>
      {/each}
    </div>
  {/if}

  <div class="path">
    <TextInput
      bind:value={input}
      bind:element={inputElement}
      aria-label="Folder path"
      aria-describedby="folder-picker-hint"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      onkeydown={onInputKeydown}
      oninput={() => {
        highlight = 0;
      }}
    />
    <p id="folder-picker-hint" class="hint">
      Tab completes a name · Enter on a path ending in / opens it
    </p>
  </div>

  <nav class="crumbs" aria-label="Breadcrumb">
    <IconButton
      icon={ArrowUp}
      label="Parent folder"
      size="sm"
      disabled={!listing?.parent}
      onclick={() => {
        if (listing?.parent) void browse(listing.parent);
      }}
    />
    <ol class="crumb-list">
      {#each crumbs as crumb, i (crumb.path)}
        {#if i > 0}<li class="sep" aria-hidden="true">
            <Icon icon={ChevronRight} size={14} />
          </li>{/if}
        <li>
          <button
            type="button"
            class="crumb"
            aria-current={i === crumbs.length - 1 ? 'location' : undefined}
            onclick={() => void browse(crumb.path)}
          >
            {crumb.label}
          </button>
        </li>
      {/each}
    </ol>
    {#if loading}<Spinner size={14} />{/if}
  </nav>

  <div class="list" aria-label="Folders">
    {#if newFolder !== null}
      <div class="new-folder">
        <Icon icon={FolderPlus} size={16} />
        <TextInput
          bind:value={newFolder}
          placeholder="Folder name"
          aria-label="New folder name"
          onkeydown={onNewFolderKeydown}
          {@attach focusOnMount}
        />
        <Button
          variant="primary"
          disabled={!newFolder.trim()}
          onclick={() => void submitNewFolder()}
        >
          Create
        </Button>
      </div>
    {/if}
    {#each entries as entry, i (entry.path)}
      <button
        type="button"
        class="entry"
        class:highlighted={i === highlight && typed.partial !== ''}
        onclick={() => void browse(entry.path)}
      >
        <Icon icon={Folder} size={16} />
        <span class="name">{entry.name}</span>
        {#if entry.isGitRepo}
          <span class="git" title="Git repository"><Icon icon={GitBranch} size={12} /> git</span>
        {/if}
      </button>
    {:else}
      {#if listing && !loading}
        <p class="empty">
          {typed.partial && typedHere
            ? `No folder starts with “${typed.partial}”.`
            : 'No folders here.'}
        </p>
      {/if}
    {/each}
  </div>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <footer class="footer">
    <Button
      variant="outline"
      disabled={!listing}
      onclick={() => {
        newFolder = '';
      }}
    >
      <Icon icon={FolderPlus} size={16} />
      New folder
    </Button>
    <span class="target" title={target ?? undefined}>
      {target ? tildify(target, homeDir) : ''}
    </span>
    <Button variant="primary" disabled={!target || opening} onclick={() => void openTarget(target)}>
      {opening ? 'Opening…' : 'Open'}
    </Button>
  </footer>
</Dialog>

<style>
  .machines {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-4) 0;
  }

  .machine {
    min-height: max(28px, var(--touch-min, 0px));
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .machine[aria-checked='true'] {
    border-color: var(--color-accent);
    background: var(--color-accent-soft);
    color: var(--color-accent);
  }

  .machine:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-3) var(--space-3) 0 var(--space-4);
  }

  .title {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .path {
    padding: var(--space-3) var(--space-4) 0;
  }

  .path :global(.input) {
    min-height: var(--control-size);
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }

  .hint {
    margin: var(--space-1) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .crumbs {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-ink-muted);
  }

  .crumb-list {
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 0;
    overflow-x: auto;
    list-style: none;
    scrollbar-width: none;
  }

  .sep {
    display: inline-flex;
    opacity: 0.6;
  }

  .crumb {
    padding: 2px var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    white-space: nowrap;
    cursor: pointer;
  }

  .crumb:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .crumb[aria-current] {
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .list {
    flex: 1;
    min-height: 0;
    padding: var(--space-1) var(--space-2);
    overflow-y: auto;
  }

  .entry,
  .new-folder {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: 40px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-md);
  }

  .entry {
    border: 0;
    background: transparent;
    color: var(--color-ink);
    text-align: left;
    cursor: pointer;
  }

  .entry :global(svg) {
    flex: none;
    color: var(--color-ink-muted);
  }

  .entry:hover,
  .entry.highlighted {
    background: var(--color-surface-hover);
  }

  .entry.highlighted {
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .git {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex: none;
    padding: 1px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .git :global(svg) {
    color: inherit;
  }

  .empty {
    margin: 0;
    padding: var(--space-5) var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  .error {
    margin: 0;
    padding: var(--space-2) var(--space-4);
    color: var(--color-danger);
    font-size: var(--text-sm);
  }

  .footer {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3);
    border-top: 1px solid var(--color-border);
  }

  .target {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
