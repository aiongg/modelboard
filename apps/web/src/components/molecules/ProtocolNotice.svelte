<script lang="ts">
  import Crosshair from '@lucide/svelte/icons/crosshair';
  import type { ItemId } from '@modelboard/shared';
  import { firstLine, type ProtocolLine } from '../../lib/core/protocolLines.ts';
  import Icon from '../atoms/Icon.svelte';
  import ItemChip from './ItemChip.svelte';
  import type { ItemChipView, OpenInRail, TranscriptTaskView } from '../types.ts';

  /** A task protocol step in the chat: one small muted line, centred like the chat's notices. */
  interface Props {
    line: Exclude<ProtocolLine, { kind: 'ask' }>;
    /** A call still waiting for its result. */
    pending: boolean;
    task: Pick<TranscriptTaskView, 'taskKey' | 'cardChip'> | undefined;
    onOpenInRail?: OpenInRail | undefined;
  }

  let { line, pending, task, onOpenInRail }: Props = $props();

  const lineRange = (from: number | null, to: number | null): string =>
    from === null ? '' : to === null || to === from ? `:${from}` : `:${from}–${to}`;

  /** The parts that have text, joined by middle dots. */
  const joined = (parts: readonly string[]): string =>
    parts.filter((part) => part.trim() !== '').join(' · ');

  const chipsFor = (ids: readonly ItemId[]) =>
    task ? ids.map((cardId) => task.cardChip({ cardId, kind: 'card', title: null })) : [];
</script>

{#snippet chips(list: readonly ItemChipView[])}
  {#if list.length > 0}
    <ul class="chips">
      {#each list as chip (chip.itemId)}
        <li>
          <ItemChip
            {chip}
            onOpen={onOpenInRail
              ? () => {
                  onOpenInRail({ kind: 'card', cardId: chip.itemId });
                }
              : undefined}
          />
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<div class="line" role="note">
  {#if line.kind === 'report'}
    <p class="text">{joined([pending ? 'Reporting…' : 'Reported', firstLine(line.state)])}</p>
    {@render chips(
      task ? line.cards.flatMap((card) => (card.cardId === null ? [] : [task.cardChip(card)])) : [],
    )}
  {:else if line.kind === 'close'}
    {@const key = line.taskId && task ? task.taskKey(line.taskId) : null}
    <p class="text">
      {joined([
        `Closed${key ? ` ${key}` : ''}`,
        line.outcome,
        firstLine(line.summary),
        line.evidence.length > 0 ? 'evidence:' : '',
      ])}
    </p>
    {@render chips(chipsFor(line.evidence))}
  {:else if line.kind === 'created'}
    <p class="text">
      {#if pending}
        Creating sub-tasks…
      {:else if line.adopted}
        This chat became
      {:else}
        {line.tasks.length === 1 ? 'Created a sub-task:' : 'Created sub-tasks:'}
      {/if}
      {#each line.tasks as created, i (created.taskId)}
        {#if i > 0},{/if}
        {#if onOpenInRail && !line.adopted}
          <button
            type="button"
            class="link"
            onclick={() => {
              onOpenInRail({ kind: 'task', taskId: created.taskId });
            }}>{created.key}</button
          >
        {:else}
          <span class="key">{created.key}</span>
        {/if}
      {/each}
    </p>
  {:else if line.kind === 'show'}
    {@const where = line.path
      ? `${line.path}${lineRange(line.from, line.to)}`
      : line.cardId
        ? 'a card'
        : ''}
    {@const path = line.path}
    {@const cardId = line.cardId}
    <button
      type="button"
      class="pointer"
      disabled={!onOpenInRail || (path === null && cardId === null)}
      onclick={() => {
        if (!onOpenInRail) return;
        if (path !== null) {
          onOpenInRail({
            kind: 'file',
            path,
            from: line.from ?? undefined,
            to: line.to ?? undefined,
            note: line.note,
          });
        } else if (cardId !== null) {
          onOpenInRail({ kind: 'card', cardId });
        }
      }}
    >
      <Icon icon={Crosshair} size={13} />
      <span class="where">{where}</span>
      {#if line.note.trim() !== ''}<span class="note">· {firstLine(line.note)}</span>{/if}
    </button>
  {:else if line.kind === 'handoff'}
    <p class="text">{joined(['Handed off to a new session', firstLine(line.summary)])}</p>
  {:else if line.kind === 'routed'}
    <p class="text routed">{line.lines.join('\n')}</p>
  {:else if line.kind === 'sentBack'}
    <p class="text">
      {line.reason === 'prose_question'
        ? 'Turn ended with a question in prose; sent back once'
        : 'Turn ended without a report; sent back once'}
    </p>
  {/if}
</div>

<style>
  .line {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
    max-width: 100%;
    margin: 0 auto;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .text {
    width: fit-content;
    max-width: 100%;
    margin: 0;
    overflow-wrap: anywhere;
    text-align: center;
  }

  .routed {
    white-space: pre-wrap;
    text-align: left;
  }

  .key {
    font-weight: var(--weight-medium);
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: var(--weight-medium);
    text-decoration: underline;
    text-decoration-color: var(--color-border-strong);
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .link:hover {
    color: var(--color-ink);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-1);
    max-width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .chips li {
    min-width: 0;
    max-width: 100%;
  }

  .pointer {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    max-width: 100%;
    min-height: 24px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-ink-muted);
    font: inherit;
    cursor: pointer;
  }

  .pointer:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .pointer:disabled {
    cursor: default;
  }

  .where {
    font-family: var(--font-mono);
    white-space: nowrap;
  }

  .note {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
