<script lang="ts">
  import type { TaskId } from '@modelboard/shared';
  import Button from '../atoms/Button.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import LoadFailed from '../molecules/LoadFailed.svelte';
  import type { ClosedBy, ClosedTaskView } from '../types.ts';

  interface Props {
    tasks: readonly ClosedTaskView[];
    /** Still listing, with nothing to show yet. */
    loading: boolean;
    error: string | null;
    onRetry: () => void;
    filter: ClosedBy | null;
    onFilter: (filter: ClosedBy | null) => void;
    onOpen: (id: TaskId) => void;
    onReopen: (id: TaskId, comment: string) => void;
  }

  let { tasks, loading, error, onRetry, filter, onFilter, onOpen, onReopen }: Props = $props();

  const FILTERS: readonly { value: ClosedBy | null; label: string }[] = [
    { value: null, label: 'Anyone' },
    { value: 'agent', label: 'Agent' },
    { value: 'plugin', label: 'Plugin' },
    { value: 'owner', label: 'You' },
  ];
  const BY_LABEL: Record<ClosedBy, string> = {
    owner: 'you',
    agent: 'an agent',
    plugin: 'a plugin',
  };

  /** The row whose Reopen asks for a comment, and the comment so far. */
  let reopening = $state<{ id: TaskId; comment: string } | null>(null);
</script>

<div class="page">
  <div class="filters" role="group" aria-label="Closed by">
    <span class="label">Closed by</span>
    {#each FILTERS as option (option.label)}
      <button
        type="button"
        class="chip"
        aria-pressed={filter === option.value}
        onclick={() => {
          onFilter(option.value);
        }}
      >
        {option.label}
      </button>
    {/each}
  </div>

  {#if error && tasks.length === 0}
    <LoadFailed message={`Couldn't list closed tasks: ${error}`} {onRetry} />
  {:else if tasks.length === 0}
    <p class="empty">{loading ? 'Loading…' : 'No closed tasks.'}</p>
  {:else}
    <ul class="list">
      {#each tasks as task (task.id)}
        <li class="row">
          <div class="head">
            <TaskStatusIcon status={task.outcome} />
            <ProjectKey projectKey={task.projectKey} color={task.color} number={task.number} />
            <button
              type="button"
              class="title"
              onclick={() => {
                onOpen(task.id);
              }}
            >
              {task.title}
            </button>
            {#if reopening?.id !== task.id}
              <Button
                onclick={() => {
                  reopening = { id: task.id, comment: '' };
                }}
              >
                Reopen
              </Button>
            {/if}
          </div>
          <p class="meta">
            {task.outcome === 'done' ? 'Done' : 'Dropped'} by {BY_LABEL[task.closedBy]}
            {#if task.closedAgo}· {task.closedAgo}{/if}
            {#if task.evidence > 0}
              · <span class="evidence">
                {task.evidence} evidence {task.evidence === 1 ? 'card' : 'cards'}
              </span>
            {/if}
          </p>
          {#if task.summary}<p class="summary">{task.summary}</p>{/if}
          {#if reopening?.id === task.id}
            <form
              class="reopen"
              onsubmit={(event) => {
                event.preventDefault();
                if (!reopening) return;
                onReopen(task.id, reopening.comment.trim());
                reopening = null;
              }}
            >
              <TextInput
                placeholder="Why it reopens (goes to the journal)"
                aria-label="Comment"
                bind:value={reopening.comment}
                autofocus
                onkeydown={(event: KeyboardEvent) => {
                  if (event.key === 'Escape') reopening = null;
                }}
              />
              <Button type="submit" variant="primary">Reopen</Button>
              <Button
                onclick={() => {
                  reopening = null;
                }}
              >
                Cancel
              </Button>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    width: 100%;
    max-width: 720px;
    margin: 0 auto;
    padding: var(--space-4);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
  }

  .label {
    margin-right: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .chip {
    height: 26px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .chip[aria-pressed='true'] {
    border-color: var(--color-border-strong);
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  .list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3) 0;
    border-bottom: 1px solid var(--color-border);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-md);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }

  .title:hover {
    text-decoration: underline;
  }

  .meta,
  .summary,
  .empty {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .summary {
    color: var(--color-ink);
    white-space: pre-wrap;
  }

  .evidence {
    color: var(--color-ink);
  }

  .reopen {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
</style>
