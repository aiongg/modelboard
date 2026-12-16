<script lang="ts">
  import NoticeBar from '../components/molecules/NoticeBar.svelte';
  import { getLayoutStore, getTasksStore } from '../lib/state/context.ts';
  import DeskShellPage from './DeskShellPage.svelte';
  import PhoneShellPage from './PhoneShellPage.svelte';

  const layout = getLayoutStore();
  const tasks = getTasksStore();
</script>

<!-- Large screens: side nav, board and task views side by side. Small screens: one at a time. -->
{#if layout.compact}
  <PhoneShellPage />
{:else}
  <DeskShellPage />
{/if}

{#if tasks.notice}
  {@const notice = tasks.notice}
  {#key notice.id}
    <NoticeBar
      text={notice.text}
      error={notice.error}
      actionLabel={notice.undo ? notice.actionLabel : undefined}
      onAction={() => {
        tasks.undoNotice();
      }}
      onDismiss={() => {
        tasks.dismissNotice();
      }}
    />
  {/key}
{/if}
