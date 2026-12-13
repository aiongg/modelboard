<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark';
  import type { AskAnswer } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { focusOnMount } from '../../lib/actions/focus.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import type { AskView } from '../types.ts';

  interface Props {
    ask: AskView;
    onDraft: (text: string) => void;
    onAnswer: (answer: AskAnswer) => void;
  }

  let { ask, onDraft, onAnswer }: Props = $props();

  const KIND_LABEL = {
    question: 'Question',
    decision: 'Decision',
    approval: 'Approval',
    review: 'Review',
  } as const;

  /** The option tapped, whose consequence shows before it is sent; null: none. */
  let chosen = $state<string | null>(null);
  /** The free answer's field is open; it opens by itself when a draft was kept. */
  let other = $state(untrack(() => ask.draft !== ''));

  const picked = $derived(ask.options.find((o) => o.id === chosen) ?? null);
  /** Approvals answer with one tap. */
  const direct = $derived(ask.kind === 'approval');
  const answered = $derived.by(() => {
    const answer = ask.answer;
    if (answer === null) return '';
    const option = ask.options.find((o) => o.id === answer.optionId);
    return [option?.label, answer.text].filter((t) => t !== undefined && t !== '').join(' · ');
  });

  function pick(id: string) {
    if (direct) {
      onAnswer({ optionId: id, text: '' });
      return;
    }
    other = false;
    chosen = chosen === id ? null : id;
  }

  function sendOther() {
    const text = ask.draft.trim();
    if (text === '') return;
    onAnswer({ optionId: null, text });
    onDraft('');
  }
</script>

<div
  class="card"
  class:open={ask.answer === null}
  role="group"
  aria-label={KIND_LABEL[ask.kind]}
  data-open-ask={ask.answer === null ? '' : undefined}
>
  <div class="head">
    <span class="icon"><Icon icon={MessageCircleQuestion} size={16} /></span>
    <span class="kind">{KIND_LABEL[ask.kind]}{ask.blocking ? ' · waits for you' : ''}</span>
  </div>
  <div class="text"><Markdown source={ask.text} /></div>
  {#if ask.answer === null}
    {#if !ask.blocking && ask.whileWaiting}
      <p class="meanwhile">Meanwhile: {ask.whileWaiting}</p>
    {/if}
    <div class="options">
      {#each ask.options as option (option.id)}
        <button
          type="button"
          class="option"
          class:chosen={chosen === option.id}
          aria-pressed={chosen === option.id}
          onclick={() => {
            pick(option.id);
          }}
        >
          {#if option.id === ask.defaultOptionId}
            <span class="default" title="The agent's default"></span>
          {/if}
          {option.label}
        </button>
      {/each}
      {#if direct && ask.options.length === 0}
        <button
          type="button"
          class="option"
          onclick={() => {
            onAnswer({ optionId: null, text: 'Denied' });
          }}
        >
          Deny
        </button>
        <button
          type="button"
          class="option"
          onclick={() => {
            onAnswer({ optionId: null, text: 'Approved' });
          }}
        >
          Allow
        </button>
      {/if}
      <button
        type="button"
        class="option other"
        class:chosen={other}
        aria-expanded={other}
        onclick={() => {
          other = !other;
          chosen = null;
        }}
      >
        Other…
      </button>
    </div>
    {#if picked}
      <div class="confirm">
        {#if picked.consequence}<p class="consequence">{picked.consequence}</p>{/if}
        <Button
          variant="primary"
          onclick={() => {
            onAnswer({ optionId: picked.id, text: '' });
          }}
        >
          Answer
        </Button>
      </div>
    {/if}
    {#if other}
      <div class="confirm">
        <textarea
          class="field"
          rows="2"
          aria-label="Your answer"
          placeholder="Your answer"
          value={ask.draft}
          oninput={(event) => {
            onDraft(event.currentTarget.value);
          }}
          onkeydown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              sendOther();
            }
          }}
          {@attach focusOnMount}></textarea>
        <Button variant="primary" disabled={ask.draft.trim() === ''} onclick={sendOther}>
          Answer
        </Button>
      </div>
    {/if}
  {:else}
    <p class="answered">
      <Icon icon={Check} size={14} />
      {answered === '' ? 'Answered' : answered}
    </p>
  {/if}
</div>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    font-size: var(--text-sm);
  }

  .card.open {
    border-color: color-mix(in srgb, var(--color-accent) 45%, transparent);
    background: var(--color-accent-soft);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .icon {
    display: inline-flex;
    color: var(--color-accent);
  }

  .text :global(p) {
    margin: 0;
  }

  .meanwhile {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .options {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .option {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 28px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-ink);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .option.chosen {
    border-color: var(--color-accent);
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }

  .other {
    color: var(--color-ink-muted);
  }

  .default {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-accent);
  }

  .confirm {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--space-2);
  }

  .consequence {
    align-self: stretch;
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 1.4;
  }

  .field {
    align-self: stretch;
    padding: var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    resize: vertical;
  }

  .field:focus {
    border-color: var(--color-focus);
    outline: none;
  }

  .answered {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-success);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }
</style>
