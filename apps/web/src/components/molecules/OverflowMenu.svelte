<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
  import { tick, type Snippet } from 'svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';
  import type { IconComponent, MenuRow } from '../types.ts';

  interface Props {
    /** Accessible name of the button and the menu. */
    label?: string;
    rows: readonly MenuRow[];
    /** Opens as a bottom sheet instead of a popover: the compact layout. */
    sheet?: boolean;
    /** Popover width, the same for every step. */
    width?: string;
    /** The menu opened, e.g. to refresh what it shows. */
    onOpen?: (() => void) | undefined;
    /** The button's icon. */
    icon?: IconComponent;
    /** Marks the button with a warning dot. */
    dot?: boolean;
    /** Which edge of the button the popover lines up with. */
    align?: 'start' | 'end';
    /** Shows above the rows, e.g. colour swatches; `close` shuts the menu after a pick. */
    header?: Snippet<[close: () => void]> | undefined;
  }

  let {
    label = 'More',
    rows,
    sheet = false,
    width = '300px',
    onOpen,
    icon = EllipsisVertical,
    dot = false,
    align = 'end',
    header,
  }: Props = $props();

  let open = $state(false);
  /** The row whose submenu shows in place of the rows. */
  let step = $state<MenuRow | null>(null);
  let anchor = $state<HTMLElement>();
  let body = $state<HTMLElement>();

  const iconSize = $derived(sheet ? 20 : 16);

  const buttons = (): HTMLButtonElement[] => [
    ...(body?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
  ];

  async function focusFirst() {
    await tick();
    buttons()[0]?.focus({ preventScroll: true });
  }

  function show() {
    open = true;
    step = null;
    onOpen?.();
    void focusFirst();
  }

  function close() {
    // A sheet hands the focus back itself; a popover only takes it back from inside.
    const inside = body?.contains(document.activeElement) ?? false;
    open = false;
    step = null;
    if (inside && !sheet) anchor?.querySelector('button')?.focus();
  }

  function choose(row: MenuRow) {
    if (row.submenu) {
      step = row;
      void focusFirst();
      return;
    }
    close();
    row.onSelect?.();
  }

  async function back() {
    const from = step?.id ?? '';
    step = null;
    await tick();
    body?.querySelector<HTMLButtonElement>(`[data-row="${from}"]`)?.focus();
  }

  // Menu pattern: arrows and Home/End move between the buttons of the step; Tab works as usual.
  function onKeydown(event: KeyboardEvent) {
    const items = buttons();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'ArrowDown'
        ? current + 1
        : event.key === 'ArrowUp'
          ? current - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null;
    if (next === null || items.length === 0) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }
</script>

<span class="overflow" bind:this={anchor} data-drag-ignore data-pan-ignore>
  <IconButton
    {icon}
    {dot}
    {label}
    size="sm"
    active={open}
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => {
      if (open) close();
      else show();
    }}
  />
  <Popover {open} {anchor} {align} {width} {label} {sheet} onClose={close}>
    <div class="body" class:sheet bind:this={body} role="presentation" onkeydown={onKeydown}>
      {#if step?.submenu}
        <button type="button" class="row" onclick={back}>
          <Icon icon={ChevronLeft} size={iconSize} />
          <span class="label">Back</span>
        </button>
        {@render step.submenu(close)}
      {:else}
        {@render header?.(close)}
        <div class="rows" role="menu" aria-label={label}>
          {#each rows as row (row.id)}
            <button
              type="button"
              class="row"
              role="menuitem"
              data-row={row.id}
              aria-haspopup={row.submenu ? 'true' : undefined}
              disabled={row.disabled !== undefined}
              title={row.description}
              onclick={() => {
                choose(row);
              }}
            >
              <Icon icon={row.icon} size={iconSize} />
              <span class="label" aria-hidden={row.description ? 'true' : undefined}>
                {row.label}
              </span>
              {#if row.description}<span class="visually-hidden">{row.description}</span>{/if}
              {#if row.warning}<span class="warning" title={row.warning}></span>{/if}
              {#if row.disabled ?? row.detail}
                <span class="detail">{row.disabled ?? row.detail}</span>
              {/if}
              {#if row.submenu}<Icon icon={ChevronRight} size={iconSize} />{/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </Popover>
</span>

<style>
  .overflow {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    overflow-y: auto;
  }

  /* The sheet pads and scrolls its content itself. */
  .body.sheet {
    padding: 0;
    overflow: visible;
  }

  .sheet .row {
    min-height: 48px;
  }

  .rows {
    display: flex;
    flex-direction: column;
  }

  /* 34px on large screens; a sheet sets `--touch-min`. */
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: max(34px, var(--touch-min, 0px));
    margin: 0;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .row:disabled {
    color: var(--color-ink-muted);
    cursor: default;
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .warning {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-warning);
  }

  .detail {
    max-width: 50%;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
