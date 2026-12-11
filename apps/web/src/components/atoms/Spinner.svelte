<script lang="ts">
  interface Props {
    size?: number;
    label?: string;
  }

  let { size = 16, label = 'Loading' }: Props = $props();
</script>

<span class="spinner" role="status" aria-label={label} style:--size="{size}px"></span>

<style>
  .spinner {
    display: inline-block;
    flex: none;
    width: var(--size);
    height: var(--size);
    border: 2px solid color-mix(in srgb, currentColor 20%, transparent);
    border-top-color: currentColor;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }
</style>
