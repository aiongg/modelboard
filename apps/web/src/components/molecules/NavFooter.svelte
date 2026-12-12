<script lang="ts">
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import HistoryIcon from '@lucide/svelte/icons/history';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Settings from '@lucide/svelte/icons/settings';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    onHistory: () => void;
    onUsage: () => void;
    onSettings: () => void;
    /** Marks Settings: Claude Code deletes chat history early. */
    settingsWarning: boolean;
    onLogOut: () => void;
  }

  let { onHistory, onUsage, onSettings, settingsWarning, onLogOut }: Props = $props();
</script>

<Button
  onclick={() => {
    onHistory();
  }}
>
  <Icon icon={HistoryIcon} size={16} />
  History
</Button>
<Button
  onclick={() => {
    onUsage();
  }}
>
  <Icon icon={ChartColumn} size={16} />
  Usage
</Button>
<Button
  onclick={() => {
    onSettings();
  }}
>
  <Icon icon={Settings} size={16} />
  Settings
  {#if settingsWarning}
    <span class="warning-dot" title="Claude Code deletes chat history early"></span>
  {/if}
</Button>
<Button
  onclick={() => {
    onLogOut();
  }}
>
  <Icon icon={LogOut} size={16} />
  Log out
</Button>

<style>
  .warning-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-warning);
  }
</style>
