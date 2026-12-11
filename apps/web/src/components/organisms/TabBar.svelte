<script lang="ts">
  import { markKeyboard } from '../../lib/actions/visualViewport.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { TabView } from '../types.ts';

  interface Props {
    tabs: readonly TabView[];
    onSelect: (id: string) => void;
    /** A full-screen item lies over it: it keeps its room but takes no input. */
    covered?: boolean;
  }

  let { tabs, onSelect, covered = false }: Props = $props();

  /** Above this a badge reads "99+". */
  const BADGE_MAX = 99;
</script>

<!-- Hidden while the on-screen keyboard is up, so a composer sits right above the keyboard. -->
<nav class="tab-bar" class:covered aria-label="Tabs" inert={covered} {@attach markKeyboard}>
  {#each tabs as tab (tab.id)}
    <button
      type="button"
      class="tab"
      class:current={tab.current}
      aria-current={tab.current ? 'page' : undefined}
      onclick={() => {
        onSelect(tab.id);
      }}
    >
      <span class="icon">
        <Icon icon={tab.icon} size={24} />
        {#if tab.badge > 0}
          <span class="badge">{tab.badge > BADGE_MAX ? `${String(BADGE_MAX)}+` : tab.badge}</span>
        {/if}
      </span>
      <span class="label">{tab.label}</span>
      {#if tab.badge > 0}<span class="visually-hidden">, {tab.badge} {tab.badgeLabel}</span>{/if}
    </button>
  {/each}
</nav>

<style>
  .tab-bar {
    display: flex;
    flex: none;
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    border-top: 1px solid var(--color-border);
    background: var(--color-chrome);
  }

  .tab-bar:global([data-keyboard]) {
    display: none;
  }

  .covered {
    visibility: hidden;
  }

  .tab {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    height: 60px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink-muted);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .tab.current {
    color: var(--color-accent);
  }

  .icon {
    position: relative;
    display: inline-grid;
  }

  .badge {
    position: absolute;
    top: -6px;
    left: 14px;
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    background: var(--color-warning);
    box-shadow: 0 0 0 2px var(--color-chrome);
    color: var(--color-on-warning);
    font-size: 0.75rem;
    font-weight: var(--weight-medium);
    line-height: 20px;
    text-align: center;
  }

  .label {
    font-size: 0.8125rem;
    font-weight: var(--weight-medium);
  }
</style>
