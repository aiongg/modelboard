<script lang="ts">
  interface Props {
    keys: string;
  }

  let { keys }: Props = $props();
</script>

<kbd>{keys}</kbd>

<style>
  kbd {
    display: inline-block;
    min-width: 1.5em;
    padding: 0 var(--space-1);
    border-radius: 4px;
    background: color-mix(in srgb, currentColor 16%, transparent);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: 1.5;
    text-align: center;
  }
</style>
