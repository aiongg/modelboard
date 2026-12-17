<script lang="ts">
  import type { QuestionAnswers } from '@modelboard/shared';
  import Check from '@lucide/svelte/icons/check';
  import Circle from '@lucide/svelte/icons/circle';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark';
  import Square from '@lucide/svelte/icons/square';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import X from '@lucide/svelte/icons/x';
  import {
    parseChoices,
    questionAnswers,
    serializeChoices,
    toggleOption,
    toggleOther,
    type AskQuestion,
    type QuestionChoice,
  } from '../../lib/core/askQuestions.ts';
  import Button from '../atoms/Button.svelte';
  import Chip from '../atoms/Chip.svelte';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    questions: readonly AskQuestion[];
    decision: 'pending' | 'allowed' | 'denied';
    /** The answers sent, once answered here. */
    answers: QuestionAnswers | null;
    /** The choices not sent yet, as `serializeChoices` keeps them. */
    draft: string;
    onDraft: (draft: string) => void;
    onAnswer: (answers: QuestionAnswers) => void;
    onDismiss: () => void;
  }

  let { questions, decision, answers, draft, onDraft, onAnswer, onDismiss }: Props = $props();

  const choices = $derived(parseChoices(draft, questions.length));
  const ready = $derived(questionAnswers(questions, choices));

  function update(index: number, next: QuestionChoice) {
    onDraft(serializeChoices(choices.map((c, i) => (i === index ? next : c))));
  }

  // Dismissed or settled some other way, the question leaves no draft behind. Answers sent
  // keep it until the server has them.
  $effect(() => {
    if (decision !== 'pending' && answers === null && draft !== '') onDraft('');
  });
</script>

<div class="card" class:pending={decision === 'pending'} role="group" aria-label="Question">
  <div class="head">
    <span class="icon"><Icon icon={MessageCircleQuestion} size={16} /></span>
    <span class="title">{questions.length === 1 ? 'Question' : 'Questions'}</span>
  </div>
  {#each questions as question, i (i)}
    {@const choice = choices[i] ?? { picked: [], other: null }}
    <section class="question">
      <p class="text">
        {#if question.header !== ''}<Chip tone="accent">{question.header}</Chip>{/if}
        <span>{question.question}</span>
      </p>
      {#if decision === 'pending'}
        <div
          class="options"
          role={question.multiSelect ? 'group' : 'radiogroup'}
          aria-label={question.question}
        >
          {#each question.options as option, j (j)}
            {@const on = choice.picked.includes(option.label)}
            <button
              type="button"
              class="option"
              class:on
              role={question.multiSelect ? 'checkbox' : 'radio'}
              aria-checked={on}
              onclick={() => {
                update(i, toggleOption(question, choice, option.label));
              }}
            >
              <span class="mark">
                <Icon
                  icon={question.multiSelect
                    ? on
                      ? SquareCheck
                      : Square
                    : on
                      ? CircleCheck
                      : Circle}
                  size={18}
                />
              </span>
              <span class="body">
                <span class="label">{option.label}</span>
                {#if option.description !== ''}
                  <span class="description">{option.description}</span>
                {/if}
              </span>
            </button>
          {/each}
          <button
            type="button"
            class="option"
            class:on={choice.other !== null}
            role={question.multiSelect ? 'checkbox' : 'radio'}
            aria-checked={choice.other !== null}
            onclick={() => {
              update(i, toggleOther(question, choice));
            }}
          >
            <span class="mark">
              <Icon
                icon={question.multiSelect
                  ? choice.other !== null
                    ? SquareCheck
                    : Square
                  : choice.other !== null
                    ? CircleCheck
                    : Circle}
                size={18}
              />
            </span>
            <span class="body"><span class="label">Other</span></span>
          </button>
          {#if choice.other !== null}
            <!-- svelte-ignore a11y_autofocus -->
            <textarea
              class="other"
              rows="2"
              placeholder="Your answer"
              aria-label={`Other answer to: ${question.question}`}
              value={choice.other}
              autofocus={choice.other === ''}
              oninput={(event) => {
                update(i, { ...choice, other: event.currentTarget.value });
              }}></textarea>
          {/if}
        </div>
      {:else if decision === 'allowed' && answers?.[question.question] !== undefined}
        <p class="answer"><Icon icon={Check} size={14} />{answers[question.question]}</p>
      {/if}
    </section>
  {/each}
  {#if decision === 'pending'}
    <div class="actions">
      <Button variant="outline" onclick={onDismiss}>Dismiss</Button>
      <Button
        variant="primary"
        disabled={ready === null}
        onclick={() => {
          if (ready) onAnswer(ready);
        }}
      >
        Send
      </Button>
    </div>
  {:else if decision === 'denied' || answers === null}
    <p class="decision" class:denied={decision === 'denied'}>
      <Icon icon={decision === 'denied' ? X : Check} size={14} />
      {decision === 'denied' ? 'Dismissed' : 'Answered'}
    </p>
  {/if}
</div>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .card.pending {
    border-color: color-mix(in srgb, var(--color-warning) 55%, transparent);
    background: var(--color-warning-soft);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .icon {
    display: inline-flex;
    color: var(--color-warning);
  }

  .title {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .question {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .text {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.4;
  }

  .options {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    width: 100%;
    min-height: 44px;
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    text-align: left;
    cursor: pointer;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .option.on {
    border-color: var(--color-accent);
    background: var(--color-accent-soft);
  }

  .mark {
    display: inline-flex;
    flex: none;
    padding-top: 1px;
    color: var(--color-ink-muted);
  }

  .option.on .mark {
    color: var(--color-accent);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .description {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 1.4;
  }

  .other {
    width: 100%;
    padding: var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    resize: vertical;
  }

  .answer {
    display: flex;
    align-items: baseline;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-success);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    white-space: pre-wrap;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .decision {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-success);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .decision.denied {
    color: var(--color-danger);
  }
</style>
