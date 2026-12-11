<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import IconButton from '../atoms/IconButton.svelte';

  interface Props {
    open: boolean;
    onClose: () => void;
    /** Drawer sections. */
    children?: Snippet;
    /** Pinned to the bottom (settings, log out). */
    footer?: Snippet;
  }

  let { open, onClose, children, footer }: Props = $props();
</script>

<Dialog {open} {onClose} label="Menu" placement="left">
  <header class="header">
    <span class="brand">Modelboard</span>
    <IconButton icon={X} label="Close menu" size="sm" onclick={onClose} />
  </header>
  <div class="sections">{@render children?.()}</div>
  {#if footer}<footer class="footer">{@render footer()}</footer>{/if}
</Dialog>

<style>
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--topbar-height);
    padding: 0 var(--space-2) 0 var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .brand {
    font-weight: var(--weight-medium);
  }

  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    flex: 1;
    min-height: 0;
    padding: var(--space-4);
    overflow-y: auto;
  }

  .footer {
    display: flex;
    justify-content: space-between;
    padding: var(--space-2) var(--space-2) calc(var(--space-2) + var(--safe-bottom));
    border-top: 1px solid var(--color-border);
  }
</style>
