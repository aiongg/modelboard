<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Plus from '@lucide/svelte/icons/plus';
  import type { Effort, ModelOption, ProjectId, TaskId } from '@modelboard/shared';
  import { projectChoices } from '../../lib/core/homeList.ts';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import Composer from '../molecules/Composer.svelte';
  import type { PickerAccount } from '../../lib/core/accounts.ts';
  import AccountPicker from '../molecules/AccountPicker.svelte';
  import ModelEffortPicker from '../molecules/ModelEffortPicker.svelte';
  import type { NewChatFolderView, NewChatTaskView, ProjectOptionView } from '../types.ts';

  /** An empty chat with the project and task it goes to above it, both changeable until the first message. */
  interface Props {
    /** Null when no project is open yet. */
    project: ProjectOptionView | null;
    projects: readonly ProjectOptionView[];
    /** '' none, 'new' a task made from the message, else the chosen task. */
    task: TaskId | 'new' | '';
    /** The project's open top-level tasks. */
    tasks: readonly NewChatTaskView[];
    draft: string;
    /** The model and effort the agent starts with, chosen from `models`. */
    model: string;
    effort: Effort;
    models: readonly ModelOption[];
    /** Why the model can't be chosen now, e.g. "m2 is offline". */
    modelsBlocked?: string | null;
    onConfigure: (patch: { model?: string; effort?: Effort }) => void;
    /** The Claude account the agent starts on, chosen from the folder's machine's `accounts`. */
    account: string | null;
    accounts: readonly PickerAccount[];
    onAccount: (account: string | null) => void;
    onDraft: (text: string) => void;
    onSend: (text: string) => boolean;
    /** Saves the text as a new task with no chat; offered while `task` is 'new'. */
    onSaveTodo: (text: string) => boolean;
    onProject: (id: ProjectId) => void;
    onTask: (task: TaskId | 'new' | '') => void;
    /** Opens the folder browser to open a folder as a project. */
    onOpenFolder: () => void;
    /** The project's folders, on this computer and other machines; the chat works in `folder`. */
    folders: readonly NewChatFolderView[];
    folder: ProjectId | null;
    /** The folder is the open task's and can't change. */
    folderFixed: boolean;
    onFolder: (id: ProjectId) => void;
    /** Opens the folder browser to add a folder to the project. */
    onAddFolder: () => void;
    /** Sheets with finger-sized rows. */
    compact: boolean;
  }

  let {
    project,
    projects,
    task,
    tasks,
    draft,
    model,
    effort,
    models,
    modelsBlocked = null,
    onConfigure,
    account,
    accounts,
    onAccount,
    onDraft,
    onSend,
    onSaveTodo,
    onProject,
    onTask,
    onOpenFolder,
    folders,
    folder,
    folderFixed,
    onFolder,
    onAddFolder,
    compact,
  }: Props = $props();

  let projectOpen = $state(false);
  let taskOpen = $state(false);
  let query = $state('');
  let projectAnchor = $state<HTMLElement>();
  let taskAnchor = $state<HTMLButtonElement>();
  let input = $state<HTMLInputElement>();

  const chosen = $derived(tasks.find((t) => t.id === task) ?? null);
  /** An existing task is chosen, listed or not. */
  const taskChosen = $derived(task !== '' && task !== 'new');
  const chosenKey = $derived(
    chosen ? `${chosen.projectKey}-${chosen.path === '' ? '…' : chosen.path}` : '',
  );
  const choices = $derived(projectChoices(projects, query));
  const placeholder = $derived(
    chosen
      ? `Message in ${chosen.projectKey}-${chosen.path}`
      : project
        ? `Message in ${project.name}`
        : 'Choose a project first',
  );

  $effect(() => {
    if (projectOpen && !compact) input?.focus();
  });

  function closeProject() {
    projectOpen = false;
    query = '';
  }

  function pickProject(id: ProjectId) {
    onProject(id);
    closeProject();
  }

  function pickTask(next: TaskId | 'new' | '') {
    onTask(next);
    taskOpen = false;
  }

  function onFind(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    const first = choices[0];
    if (!first) return;
    event.preventDefault();
    pickProject(first.id);
  }
</script>

{#snippet projectRow(p: ProjectOptionView)}
  <button
    type="button"
    class="option"
    class:touch={compact}
    aria-pressed={project?.id === p.id}
    onclick={() => {
      pickProject(p.id);
    }}
  >
    <span class="swatch" style:--project="var(--project-{p.color})"></span>
    <span class="name">{p.name}</span>
    <span class="key">{p.key}</span>
    <span class="check">
      {#if project?.id === p.id}<Icon icon={Check} size={16} />{/if}
    </span>
  </button>
{/snippet}

{#snippet folderLine(f: NewChatFolderView)}
  <span class="path">{f.path}</span>
  {#if f.machine}<span class="machine">{f.machine}</span>{/if}
{/snippet}

{#snippet taskRow(t: NewChatTaskView)}
  <button
    type="button"
    class="option"
    class:touch={compact}
    aria-pressed={task === t.id}
    onclick={() => {
      pickTask(t.id);
    }}
  >
    <ProjectKey projectKey={t.projectKey} color={t.color} path={t.path} />
    <span class="name">{t.title}</span>
    <span class="check">
      {#if task === t.id}<Icon icon={Check} size={16} />{/if}
    </span>
  </button>
{/snippet}

<div class="screen">
  <div class="where">
    <span class="slot" bind:this={projectAnchor}>
      <button
        type="button"
        class="where-row"
        class:touch={compact}
        aria-haspopup="dialog"
        aria-expanded={projectOpen}
        onclick={() => {
          projectOpen = !projectOpen;
        }}
      >
        <span class="label">Project</span>
        <span class="value">
          {#if project}
            <span class="swatch" style:--project="var(--project-{project.color})"></span>
            <span class="text">{project.name}</span>
          {:else}
            <span class="text muted">Choose a project</span>
          {/if}
        </span>
        <Icon icon={ChevronDown} size={16} />
      </button>
      <Popover
        open={projectOpen}
        anchor={projectAnchor}
        sheet={compact}
        width="320px"
        label="Project"
        title="Project"
        onClose={closeProject}
      >
        <div class="picker">
          <div class="find">
            <TextInput
              type="search"
              placeholder="Find a project"
              aria-label="Find a project"
              bind:element={input}
              bind:value={query}
              onkeydown={onFind}
            />
          </div>
          <div class="options">
            {#each choices as p (p.id)}
              {@render projectRow(p)}
            {/each}
            {#if choices.length === 0}
              <p class="empty">No project matches.</p>
            {/if}
            <hr class="divider" />
            <button
              type="button"
              class="option"
              class:touch={compact}
              onclick={() => {
                closeProject();
                onOpenFolder();
              }}
            >
              <Icon icon={FolderPlus} size={16} />
              <span class="name muted">Open a folder as a project</span>
            </button>
          </div>
        </div>
      </Popover>
    </span>

    <div class="slot task-row" class:touch={compact}>
      <!-- On a phone the three segments need the label's room. -->
      {#if !compact}<span class="label">Task</span>{/if}
      <div class="segments" role="group" aria-label="Task">
        <button
          type="button"
          class="segment"
          disabled={project === null}
          aria-pressed={task === ''}
          onclick={() => {
            pickTask('');
          }}
        >
          <span class="text">Chat</span>
        </button>
        <button
          type="button"
          class="segment"
          disabled={project === null}
          aria-pressed={task === 'new'}
          onclick={() => {
            pickTask('new');
          }}
        >
          <span class="text">New task</span>
        </button>
        <button
          type="button"
          class="segment"
          bind:this={taskAnchor}
          disabled={project === null}
          aria-pressed={taskChosen}
          aria-haspopup="dialog"
          aria-expanded={taskOpen}
          aria-label={chosen ? `Task ${chosenKey}: ${chosen.title}` : 'Select a task'}
          title={chosen?.title}
          onclick={() => {
            taskOpen = !taskOpen;
          }}
        >
          <span class="text">{chosen ? chosenKey : 'Select'}</span>
          <Icon icon={ChevronDown} size={16} />
        </button>
      </div>
      <Popover
        open={taskOpen}
        anchor={taskAnchor}
        sheet={compact}
        align="end"
        width="360px"
        label="Task"
        title={project ? `Task in ${project.name}` : 'Task'}
        onClose={() => {
          taskOpen = false;
        }}
      >
        <div class="options">
          {#each tasks as t (t.id)}
            {@render taskRow(t)}
          {:else}
            <p class="empty">No open tasks in this project.</p>
          {/each}
        </div>
      </Popover>
    </div>

    {#if project}
      <div class="folders" role="group" aria-label="Folder">
        <span class="label folders-label" class:touch={compact}>Folder</span>
        <div class="folder-list">
          {#each folders as f (f.id)}
            {#if folderFixed}
              <span class="folder fixed" class:touch={compact}>{@render folderLine(f)}</span>
            {:else}
              <button
                type="button"
                class="folder"
                class:touch={compact}
                aria-pressed={folder === f.id}
                onclick={() => {
                  onFolder(f.id);
                }}
              >
                <span class="radio" class:on={folder === f.id}></span>
                {@render folderLine(f)}
              </button>
            {/if}
          {/each}
          {#if !folderFixed}
            <button type="button" class="folder add" class:touch={compact} onclick={onAddFolder}>
              <Icon icon={Plus} size={16} />
              <span class="muted">Add folder</span>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  <div class="fill"></div>

  <div class="footer">
    <Composer
      running={false}
      {compact}
      {draft}
      attachments={[]}
      {onDraft}
      {onSend}
      onSaveTodo={task === 'new' ? onSaveTodo : undefined}
      onStop={() => undefined}
      onDetach={() => undefined}
      onOpenItem={() => undefined}
      commands={[]}
      onNeedCommands={() => undefined}
      {placeholder}
      {toolbar}
    />
  </div>
</div>

{#snippet toolbar()}
  <ModelEffortPicker {model} {effort} {models} blocked={modelsBlocked} onChange={onConfigure} />
  <AccountPicker {account} {accounts} blocked={modelsBlocked} onChange={onAccount} />
{/snippet}

<style>
  .screen {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 720px;
    margin: 0 auto;
  }

  .where {
    display: flex;
    flex: none;
    flex-direction: column;
    border-bottom: 1px solid var(--color-border);
  }

  /* With the keyboard up, the rows scroll so the composer keeps its room. Only then: on a wide
     screen the pickers' popovers hang below the rows, and a scroller would clip them. */
  :global([data-keyboard]) .where {
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
  }

  .slot {
    position: relative;
    display: block;
  }

  .where-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: 40px;
    padding: 0 var(--space-3);
    border: 0;
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .where-row.touch {
    min-height: 48px;
    font-size: var(--text-md);
  }

  .where-row:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .where-row:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .task-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 40px;
    padding: var(--space-1) var(--space-3);
    font-size: var(--text-sm);
  }

  .task-row.touch {
    padding: var(--space-1) var(--space-3);
    font-size: var(--text-md);
  }

  .segments {
    display: flex;
    flex: 1;
    min-width: 0;
    padding: 2px;
    gap: 2px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
  }

  .segment {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    min-width: 0;
    min-height: 28px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: calc(var(--radius-sm) - 2px);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
  }

  .touch .segment {
    min-height: 48px;
    padding: 0 var(--space-1);
  }

  .segment:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .segment[aria-pressed='true'],
  .segment[aria-pressed='true']:hover:not(:disabled) {
    background: var(--color-accent);
    color: var(--color-ink-inverse);
  }

  .segment:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .label {
    flex: none;
    width: 64px;
    color: var(--color-ink-muted);
  }

  .value {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .text,
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .swatch {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background: var(--project);
  }

  .fill {
    flex: 1;
  }

  .folders {
    display: flex;
    gap: var(--space-3);
    padding: 0 var(--space-3) var(--space-1);
    font-size: var(--text-sm);
  }

  .folders-label {
    display: flex;
    align-items: center;
    height: 40px;
  }

  .folders-label.touch {
    height: 48px;
    font-size: var(--text-md);
  }

  .folder-list {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .folder {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 40px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
  }

  .folder.touch {
    min-height: 48px;
    font-size: var(--text-md);
  }

  button.folder {
    cursor: pointer;
  }

  button.folder:hover {
    background: var(--color-surface-hover);
  }

  .folder.fixed {
    padding-left: 0;
  }

  .radio {
    flex: none;
    width: 14px;
    height: 14px;
    border: 1.5px solid var(--color-ink-muted);
    border-radius: var(--radius-pill);
  }

  .radio.on {
    border: 4px solid var(--color-accent);
  }

  .path {
    min-width: 0;
    overflow: hidden;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .machine {
    flex: none;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 18px;
  }

  /* Gives up height to the composer's field when the screen is short. */
  .footer {
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    min-height: 0;
    padding: var(--space-2) var(--space-3) var(--keyboard-safe-bottom, 0px);
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .picker {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }

  .find {
    flex: none;
    padding: var(--space-2);
  }

  .options {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-2);
  }

  .option {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .option.touch {
    min-height: 48px;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .name {
    flex: 1;
  }

  .key {
    flex: none;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .check {
    display: inline-flex;
    flex: none;
    width: 16px;
    color: var(--color-accent);
  }

  .divider {
    flex: none;
    width: 100%;
    margin: var(--space-1) 0;
    border: 0;
    border-top: 1px solid var(--color-border);
  }

  .empty {
    margin: 0;
    padding: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
