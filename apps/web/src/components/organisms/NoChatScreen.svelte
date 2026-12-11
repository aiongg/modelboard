<script lang="ts">
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    onChats: () => void;
  }

  let { onChats }: Props = $props();
</script>

<section class="screen" aria-label="Chat">
  <Icon icon={MessageSquare} size={40} />
  <p class="text">The chat you open last shows here.</p>
  <Button variant="primary" size="lg" onclick={onChats}>Go to Chats</Button>
</section>

<style>
  .screen {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-4);
    height: 100%;
    padding: var(--safe-top) var(--space-5) 0;
    background: var(--color-surface);
    color: var(--color-ink-muted);
    text-align: center;
  }

  .text {
    margin: 0;
    font-size: var(--text-md);
  }
</style>
