<script lang="ts">
  import type { SlashCommand } from '@modelboard/shared';

  interface Props {
    id: string;
    commands: readonly SlashCommand[];
    selected: number;
    onPick: (command: SlashCommand) => void;
  }

  let { id, commands, selected, onPick }: Props = $props();

  let list = $state<HTMLElement>();

  $effect(() => {
    list?.children[selected]?.scrollIntoView({ block: 'nearest' });
  });
</script>

<!-- A press must not take focus from the text field: that would close the keyboard and the list. -->
<ul
  {id}
  class="commands"
  role="listbox"
  aria-label="Commands"
  data-scroll-region
  bind:this={list}
  onmousedown={(event) => {
    event.preventDefault();
  }}
>
  {#each commands as command, index (command.name)}
    <li id="{id}-{index}" role="option" aria-selected={index === selected}>
      <button
        type="button"
        class="command"
        class:selected={index === selected}
        tabindex="-1"
        onclick={() => {
          onPick(command);
        }}
      >
        <span class="head">
          <span class="name">/{command.name}</span>
          <span class="hint">{command.argumentHint}</span>
        </span>
        <span class="description">{command.description}</span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .commands {
    min-height: 0;
    max-height: min(280px, 40dvh);
    margin: 0;
    padding: var(--space-1);
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
  }

  .command {
    display: flex;
    flex-direction: column;
    width: 100%;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .command:hover,
  .command.selected {
    background: var(--color-surface-hover);
  }

  /* A long name wraps, so it can be read in full; the hint then takes its own line. */
  .head {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--space-2);
    max-width: 100%;
  }

  .name {
    min-width: 0;
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
  }

  .hint,
  .description {
    max-width: 100%;
    overflow: hidden;
    color: var(--color-ink-muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
