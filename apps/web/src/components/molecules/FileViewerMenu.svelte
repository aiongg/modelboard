<script lang="ts">
  import AppWindow from '@lucide/svelte/icons/app-window';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Code from '@lucide/svelte/icons/code';
  import Download from '@lucide/svelte/icons/download';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Eye from '@lucide/svelte/icons/eye';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';

  interface Props {
    /** Full screen on a phone: back and forward live here instead of the header. */
    touch: boolean;
    canBack: boolean;
    canForward: boolean;
    onBack: () => void;
    onForward: () => void;
    /** The file is Markdown, so it can show rendered or as source. */
    markdown: boolean;
    markdownSource: boolean;
    onToggleSource: () => void;
    /** Shows the file in a window of its own; absent: no such row. */
    onOpenInNewWindow?: (() => void) | undefined;
    /** The path is a file, not a folder. */
    canOpenInNewWindow: boolean;
    /** Where the file downloads from; null for a folder: no such row. */
    downloadUrl: string | null;
  }

  let {
    touch,
    canBack,
    canForward,
    onBack,
    onForward,
    markdown,
    markdownSource,
    onToggleSource,
    onOpenInNewWindow,
    canOpenInNewWindow,
    downloadUrl,
  }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  function choose(action: () => void): void {
    open = false;
    action();
  }
</script>

<span class="menu-anchor" bind:this={anchor}>
  <IconButton
    icon={Ellipsis}
    label="More"
    size="sm"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => {
      open = !open;
    }}
  />
  <Popover
    {open}
    {anchor}
    align="end"
    width="220px"
    label="File actions"
    onClose={() => {
      open = false;
    }}
  >
    <div class="menu" role="menu" aria-label="File actions">
      {#if touch}
        <button
          type="button"
          class="item"
          role="menuitem"
          disabled={!canBack}
          onclick={() => {
            choose(onBack);
          }}
        >
          <Icon icon={ArrowLeft} size={16} /> Previous file
        </button>
        <button
          type="button"
          class="item"
          role="menuitem"
          disabled={!canForward}
          onclick={() => {
            choose(onForward);
          }}
        >
          <Icon icon={ArrowRight} size={16} /> Next file
        </button>
      {/if}
      {#if markdown}
        <button
          type="button"
          class="item"
          role="menuitem"
          onclick={() => {
            choose(onToggleSource);
          }}
        >
          <Icon icon={markdownSource ? Eye : Code} size={16} />
          {markdownSource ? 'Show rendered' : 'Show source'}
        </button>
      {/if}
      {#if onOpenInNewWindow}
        <button
          type="button"
          class="item"
          role="menuitem"
          disabled={!canOpenInNewWindow}
          onclick={() => {
            choose(onOpenInNewWindow);
          }}
        >
          <Icon icon={AppWindow} size={16} /> Open in new window
        </button>
      {/if}
      {#if downloadUrl}
        <!-- A plain link, so the browser's own download takes the bytes, iOS Safari included. -->
        <a
          class="item"
          role="menuitem"
          href={downloadUrl}
          download
          onclick={() => {
            open = false;
          }}
        >
          <Icon icon={Download} size={16} /> Download
        </a>
      {/if}
      {#if !touch && !markdown && !onOpenInNewWindow && !downloadUrl}
        <p class="item none">No actions for this file</p>
      {/if}
    </div>
  </Popover>
</span>

<style>
  .menu-anchor {
    position: relative;
    display: inline-flex;
  }

  .menu {
    display: flex;
    flex-direction: column;
    padding: var(--space-1);
  }

  /* `--touch-min` comes from a touch header. */
  .item {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: max(var(--control-size-sm), var(--touch-min, 0px));
    margin: 0;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }

  .item:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .item:disabled,
  .item.none {
    color: var(--color-ink-muted);
    cursor: default;
  }
</style>
