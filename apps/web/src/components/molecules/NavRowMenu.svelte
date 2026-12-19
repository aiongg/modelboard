<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Pin from '@lucide/svelte/icons/pin';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import { NAV_ROW_BUTTON_ATTR, refocusRow } from '../../lib/actions/navRow.ts';
  import type { NavItemView, NavRowMenuView } from '../types.ts';

  /**
   * A side nav row's menu (long press, right-click, Shift+F10): Pin or Unpin, Done (Close chat),
   * and Drop for a task. It opens at the pointer or under the row, kept on screen, over a scrim
   * the row stands above.
   */
  interface Props {
    menu: NavRowMenuView;
    onPin: (item: NavItemView) => void;
    onClose: (item: NavItemView) => void;
    onDrop: (item: NavItemView) => void;
    onDismiss: () => void;
    /** Finger-sized items. */
    touch?: boolean;
  }

  let { menu, onPin, onClose, onDrop, onDismiss, touch = false }: Props = $props();

  const item = $derived(menu.item);
  const isTask = $derived(item.ref.kind === 'task');

  /** Places the menu, raises its row, focuses its first item, and gives the focus back after. */
  const place: Attachment<HTMLElement> = (node) => {
    const { row, x, y, rowTop } = menu;
    const margin = 12;
    const { offsetWidth: width, offsetHeight: height } = node;
    const below = y + height <= window.innerHeight - margin;
    const top = below ? y : Math.max(margin, rowTop - 6 - height);
    node.style.left = `${String(Math.max(margin, Math.min(x, window.innerWidth - width - margin)))}px`;
    node.style.top = `${String(Math.min(top, window.innerHeight - height - margin))}px`;
    row.setAttribute('data-pressed', '');
    const button = row.querySelector<HTMLElement>(`[${NAV_ROW_BUTTON_ATTR}]`);
    const refocus = button ? refocusRow(button) : () => undefined;
    node.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    return () => {
      row.removeAttribute('data-pressed');
      // Back to the row (or the one in its place), unless the focus went elsewhere.
      if (node.contains(document.activeElement) || document.activeElement === document.body) {
        refocus();
      }
    };
  };

  function choose(act: (item: NavItemView) => void) {
    const chosen = item;
    onDismiss();
    act(chosen);
  }

  function onKeydown(event: KeyboardEvent) {
    const items = [
      ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ];
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = at + 1;
    else if (event.key === 'ArrowUp') next = at - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      onDismiss();
      return;
    }
    if (next === null) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }
</script>

<div
  class="scrim"
  class:touch
  role="presentation"
  onpointerdown={(event) => {
    event.preventDefault();
    onDismiss();
  }}
  oncontextmenu={(event) => {
    event.preventDefault();
    onDismiss();
  }}
></div>
<div
  class="menu"
  class:touch
  role="menu"
  tabindex="-1"
  aria-label="{item.title} actions"
  onkeydown={onKeydown}
  {@attach place}
>
  <button
    type="button"
    role="menuitem"
    onclick={() => {
      choose(onPin);
    }}
  >
    <Icon icon={item.pinned ? PinOff : Pin} size={touch ? 18 : 16} />
    {item.pinned ? 'Unpin' : 'Pin'}
  </button>
  <button
    type="button"
    role="menuitem"
    class="ok"
    onclick={() => {
      choose(onClose);
    }}
  >
    <Icon icon={isTask ? Check : X} size={touch ? 18 : 16} />
    {isTask ? 'Done' : 'Close chat'}
  </button>
  {#if isTask}
    <hr />
    <button
      type="button"
      role="menuitem"
      class="danger"
      onclick={() => {
        choose(onDrop);
      }}
    >
      <Icon icon={Trash2} size={touch ? 18 : 16} />
      Drop
    </button>
  {/if}
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-tooltip) - 2);
  }

  .scrim.touch {
    background: rgb(20 20 25 / 0.18);
  }

  .menu {
    position: fixed;
    z-index: var(--z-tooltip);
    width: 190px;
    padding: var(--space-1);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    box-shadow: var(--shadow-dialog);
    animation: pop var(--duration-fast) var(--ease-out);
  }

  .menu.touch {
    width: 230px;
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }

  button {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    height: 32px;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .touch button {
    height: 46px;
  }

  button:hover,
  button:focus-visible {
    background: var(--color-surface-hover);
    outline: none;
  }

  .ok :global(svg) {
    color: var(--color-success);
  }

  .danger :global(svg) {
    color: var(--color-danger);
  }

  hr {
    margin: var(--space-1) 0;
    border: 0;
    border-top: 1px solid var(--color-border);
  }
</style>
