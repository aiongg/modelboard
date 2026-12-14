<script lang="ts">
  import type { ProjectColor } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';

  /**
   * A sub-task's place in its tree, two lines: the direct parent (key and title, a button), and
   * under it, indented behind an L-shaped connector, the sub-task itself (`child`).
   */
  interface Props {
    parent: {
      readonly projectKey: string;
      readonly color: ProjectColor;
      readonly path: string;
      readonly title: string;
      readonly onOpen: () => void;
    };
    child: Snippet;
    /** Small screens: each line is 48px high. */
    compact?: boolean;
  }

  let { parent, child, compact = false }: Props = $props();
</script>

<div class="tree" class:compact>
  <button type="button" class="line parent" onclick={parent.onOpen}>
    <ProjectKey projectKey={parent.projectKey} color={parent.color} path={parent.path} />
    <span class="title">{parent.title}</span>
  </button>
  <div class="line sub">
    <span class="connector" aria-hidden="true"></span>
    {@render child()}
  </div>
</div>

<style>
  .tree {
    --line: 26px;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .tree.compact {
    --line: 48px;
  }

  .line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    height: var(--line);
    font-size: var(--text-sm);
  }

  .parent {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  /* The L: down from the parent line's key, then across to the sub-task. */
  .connector {
    flex: none;
    align-self: flex-start;
    width: 10px;
    height: 50%;
    margin-left: 4px;
    border-bottom: 1px solid var(--color-ink-muted);
    border-left: 1px solid var(--color-ink-muted);
    border-bottom-left-radius: 4px;
    opacity: 0.6;
  }
</style>
