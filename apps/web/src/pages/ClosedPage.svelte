<script lang="ts">
  import type { TaskId } from '@modelboard/shared';
  import { onMount } from 'svelte';
  import ClosedList from '../components/organisms/ClosedList.svelte';
  import type { ClosedBy, ClosedTaskView } from '../components/types.ts';
  import { taskPath } from '../lib/routing/routes.ts';
  import {
    getBoardSlotsStore,
    getProjectsStore,
    getRouter,
    getTasksStore,
  } from '../lib/state/context.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { TaskNavViews } from './taskNavViews.ts';

  const tasks = getTasksStore();
  const router = getRouter();
  const views = new TaskNavViews(tasks, getProjectsStore(), getBoardSlotsStore());

  interface Props {
    onChrome: SetPageChrome;
  }

  let { onChrome }: Props = $props();

  $effect(() => {
    onChrome({ header });
    return () => {
      onChrome({});
    };
  });

  let filter = $state<ClosedBy | null>(null);

  function load() {
    void tasks.loadClosed();
  }

  onMount(load);

  const rows = $derived.by(() => {
    const now = Date.now();
    return (tasks.closed.data ?? [])
      .flatMap((t) => views.closedRow(t, now) ?? [])
      .filter((v: ClosedTaskView) => filter === null || v.closedBy === filter);
  });
</script>

{#snippet header()}
  <h1 class="title">Closed</h1>
{/snippet}

<svelte:head>
  <title>Closed · Modelboard</title>
</svelte:head>

<ClosedList
  tasks={rows}
  loading={tasks.closed.loading || tasks.closed.data === null}
  error={tasks.closed.error}
  onRetry={load}
  {filter}
  onFilter={(next: ClosedBy | null) => {
    filter = next;
  }}
  onOpen={(id: TaskId) => {
    router.navigate(taskPath(id));
  }}
  onReopen={(id: TaskId, comment: string) => {
    tasks.reopen(id, comment);
  }}
/>

<style>
  .title {
    margin: 0;
    padding: 0 var(--space-4);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }
</style>
