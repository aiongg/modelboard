<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import type { AskId } from '@modelboard/shared';
  import { tick, untrack } from 'svelte';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import type { WaitingPromptView } from '../types.ts';

  /**
   * What the sub-tasks of the task on screen wait on, above its composer: one prompt, the others
   * behind "2 more".
   */
  interface Props {
    /** Oldest first. */
    prompts: readonly WaitingPromptView[];
    onAnswer: (id: AskId, decision: 'allow' | 'deny') => void;
    /** Opens the prompt in its sub-task's chat. */
    onOpen: (id: AskId) => void;
  }

  let { prompts, onAnswer, onOpen }: Props = $props();

  /** How long the buttons rest after a prompt went and another took its place. */
  const HOLD_MS = 600;

  let expanded = $state(false);
  /** The prompt shown alone; it stays until settled, also when an older one arrives late. */
  let currentId = $state<AskId | null>(null);
  /** The prompt whose whole input shows. */
  let unfolded = $state<AskId | null>(null);
  /** Prompts whose text runs past its two lines. */
  let cut = $state<Partial<Record<AskId, boolean>>>({});
  let held = $state(false);
  let list = $state<HTMLElement>();
  /** The open list keeps its height, so a prompt added at its end moves none of the others. */
  let height = $state<number | null>(null);

  const current = $derived(prompts.find((p) => p.id === currentId) ?? prompts[0]);
  const all = $derived(expanded && prompts.length > 1);
  const shown = $derived(all ? prompts : current ? [current] : []);

  $effect(() => {
    const id = current?.id ?? null;
    untrack(() => {
      currentId = id;
    });
    if (prompts.length < 2) expanded = false;
  });

  // A prompt that goes leaves its place to another: a tap meant for the first must not reach it.
  let before: readonly AskId[] = [];
  let release: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const ids = shown.map((p) => p.id);
    const moved = before.length === 0 || before.some((id) => !ids.includes(id));
    before = ids;
    if (!moved || ids.length === 0) return;
    held = true;
    clearTimeout(release);
    release = setTimeout(() => {
      held = false;
    }, HOLD_MS);
    height = null;
    if (untrack(() => all)) void lockHeight();
  });
  $effect(() => () => {
    clearTimeout(release);
  });

  async function lockHeight() {
    await tick();
    height = list?.offsetHeight ?? null;
  }

  function toggle() {
    expanded = !expanded;
    height = null;
    if (expanded) void lockHeight();
  }

  /** Whether a tap would show more of the prompt than its two lines. */
  const hasMore = (prompt: WaitingPromptView): boolean =>
    cut[prompt.id] === true || prompt.reason !== null || prompt.rest.length > 0 || prompt.truncated;

  /** Notes whether the element's text is cut by its clamp. */
  const measured = (id: AskId) => (el: HTMLElement) => {
    const measure = () => {
      if (untrack(() => unfolded) !== id) cut[id] = el.scrollHeight > el.clientHeight + 1;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  };
</script>

{#snippet text(prompt: WaitingPromptView, open: boolean)}
  <span class="text">
    <span
      class="main"
      class:clamp={!open}
      class:prose={prompt.question}
      {@attach measured(prompt.id)}
    >
      {#if prompt.label !== ''}<span class="label">{prompt.label}</span>{/if}{prompt.main}
    </span>
    {#if open}
      {#if prompt.reason}<span class="reason">{prompt.reason}</span>{/if}
      {#each prompt.rest as field (field.name)}
        <span class="field"><span class="label">{field.name}</span>{field.value}</span>
      {/each}
      {#if prompt.truncated}
        <span class="reason">The rest is too long to show here. Open the chat to see it.</span>
      {/if}
    {/if}
  </span>
{/snippet}

{#if shown.length > 0}
  <section class="strip" aria-label="Sub-tasks waiting for you">
    {#if all}
      <div class="bar">
        <span>{prompts.length} waiting for you</span>
        <button type="button" class="count" aria-expanded="true" onclick={toggle}>
          Show one <Icon icon={ChevronDown} size={14} />
        </button>
      </div>
    {/if}
    <ul
      class="list"
      class:all
      bind:this={list}
      style:height={height === null ? null : `${height}px`}
    >
      {#each shown as prompt (prompt.id)}
        {@const open = unfolded === prompt.id}
        <li class="prompt">
          <div class="head">
            <ProjectKey projectKey={prompt.projectKey} color={prompt.color} path={prompt.path} />
            <span class="title">{prompt.title}</span>
            {#if !all && prompts.length > 1}
              <button type="button" class="count" aria-expanded="false" onclick={toggle}>
                {prompts.length - 1} more <Icon icon={ChevronUp} size={14} />
              </button>
            {/if}
          </div>
          {#if open || hasMore(prompt)}
            <button
              type="button"
              class="body"
              aria-expanded={open}
              title={open ? 'Show less' : 'Show all of it'}
              onclick={() => {
                unfolded = open ? null : prompt.id;
                height = null;
                if (all) void lockHeight();
              }}
            >
              {@render text(prompt, open)}
              <Icon icon={open ? ChevronUp : ChevronDown} size={14} />
            </button>
          {:else}
            <div class="body">{@render text(prompt, false)}</div>
          {/if}
          <div class="actions">
            <Button
              onclick={() => {
                onOpen(prompt.id);
              }}
            >
              {prompt.question ? 'Open to answer' : 'Open'}
            </Button>
            {#if !prompt.question}
              <span class="gap"></span>
              <Button
                variant="outline"
                disabled={held}
                onclick={() => {
                  onAnswer(prompt.id, 'deny');
                }}
              >
                Deny
              </Button>
              <Button
                variant="primary"
                disabled={held}
                onclick={() => {
                  onAnswer(prompt.id, 'allow');
                }}
              >
                Allow
              </Button>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .strip {
    flex: none;
    border: 1px solid color-mix(in srgb, var(--color-warning) 55%, transparent);
    border-radius: var(--radius-md);
    background: var(--color-warning-soft);
    font-size: var(--text-sm);
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .list.all {
    max-height: 55dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .prompt {
    display: flex;
    flex-direction: column;
    padding: var(--space-1) var(--space-3);
  }

  .prompt + .prompt,
  .bar + .list {
    border-top: 1px solid var(--color-border);
  }

  .bar,
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 32px;
  }

  .bar {
    justify-content: space-between;
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    min-width: 44px;
    min-height: 44px;
    padding: 0 0 0 var(--space-2);
    border: 0;
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    cursor: pointer;
  }

  .body {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 44px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--color-code-bg);
    color: var(--color-ink);
    font: inherit;
    text-align: left;
  }

  button.body {
    cursor: pointer;
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
    max-height: 35dvh;
    overflow-y: auto;
  }

  .main,
  .field {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: 1.4;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .main.prose {
    font-family: inherit;
    font-size: inherit;
  }

  /* The full text scrolls as one; its parts keep their height. */
  .text > * {
    flex: none;
  }

  .clamp {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .label,
  .reason {
    color: var(--color-ink-muted);
  }

  .label {
    margin-right: 1ch;
  }

  .reason {
    font-size: var(--text-xs);
  }

  .actions {
    display: flex;
    margin-top: var(--space-1);
    align-items: center;
    gap: var(--space-2);
  }

  .actions :global(.button) {
    min-width: 64px;
    min-height: 44px;
  }

  .actions > :global(.button:first-child) {
    margin-left: calc(-1 * var(--space-2));
  }

  .gap {
    flex: 1;
  }
</style>
