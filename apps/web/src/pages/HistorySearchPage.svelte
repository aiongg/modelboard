<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import HistorySearchScreen from '../components/organisms/HistorySearchScreen.svelte';
  import HistorySimilarSheet from '../components/organisms/HistorySimilarSheet.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type { HistoryGroupView } from '../components/types.ts';
  import type { HistorySearchInput, MergedHitGroup } from '../lib/core/history.ts';
  import { errorMessage } from '../lib/ports/errors.ts';
  import { historyReaderPath } from '../lib/routing/routes.ts';
  import { getHistoryStore, getMachinesStore, getRouter } from '../lib/state/context.ts';
  import { conversationView, hitGroupView, hitTarget, machineName } from './historyViews.ts';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  const history = getHistoryStore();
  const machines = getMachinesStore();
  const router = getRouter();

  onMount(() => {
    history.search();
    void history.loadFacets();
  });

  const hasQuery = $derived(history.input.query.trim() !== '');

  // The recent list follows the project and account filters.
  const recentFilters = $derived(
    hasQuery ? null : `${history.input.project}\n${history.input.account}`,
  );
  $effect(() => {
    if (recentFilters === null) return;
    untrack(() => {
      history.loadRecent();
    });
  });

  const name = (group: { machine: MergedHitGroup['machine'] }, several: boolean) =>
    several ? machineName(machines, group.machine) : null;

  const results = $derived(
    history.results.map((g) => hitGroupView(g, name(g, history.answered > 1))),
  );
  const recentSeveral = $derived(history.recentAnswers.filter((a) => a.kind === 'done').length > 1);
  const recent = $derived(history.recent.map((c) => conversationView(c, name(c, recentSeveral))));
  const severalAsked = $derived(history.answers.length > 1);
  const notes = $derived(
    history.notes.map((note) => ({
      key: `${note.machine ?? ''}:${note.text}`,
      text: severalAsked ? `${machineName(machines, note.machine)}: ${note.text}` : note.text,
      failed: note.failed,
    })),
  );
  const recentNotes = $derived(
    history.recentAnswers.flatMap((a) =>
      a.kind === 'failed'
        ? [
            {
              key: `${a.machine ?? ''}:${a.message}`,
              text:
                history.recentAnswers.length > 1
                  ? `${machineName(machines, a.machine)}: ${a.message}`
                  : a.message,
              failed: true,
            },
          ]
        : [],
    ),
  );

  function open(groups: readonly MergedHitGroup[], key: string, hit: string | null) {
    const group = groups.find((g) => g.key === key);
    if (!group) return;
    const { machine, id, at } = hitTarget(group, hit);
    similarOpen = false;
    router.navigate(historyReaderPath(machine, id, at));
  }

  function openConversation(key: string) {
    const conversation = history.recent.find((c) => c.key === key);
    if (conversation) router.navigate(historyReaderPath(conversation.machine, conversation.id));
  }

  let similarOpen = $state(false);
  let similarGroups = $state.raw<MergedHitGroup[] | null>(null);
  let similarError = $state<string | null>(null);
  let similarRun = 0;
  const similarViews = $derived<HistoryGroupView[] | null>(
    similarGroups?.map((g) => hitGroupView(g, null)) ?? null,
  );

  async function showSimilar(key: string, hit: string) {
    const group = history.results.find((g) => g.key === key);
    if (!group) return;
    const run = ++similarRun;
    similarOpen = true;
    similarGroups = null;
    similarError = null;
    try {
      const groups = await history.similar(group.machine, hit);
      if (run === similarRun) similarGroups = groups;
    } catch (error) {
      if (run === similarRun) similarError = errorMessage(error);
    }
  }
</script>

<ItemFullscreen>
  <HistorySearchScreen
    input={history.input}
    onInput={(patch: Partial<HistorySearchInput>) => {
      history.set(patch);
    }}
    projects={history.projects.map((p) => ({ value: p.key, label: p.name }))}
    accounts={history.accounts.map((a) => ({ value: a, label: a }))}
    {results}
    searching={history.searching}
    notes={hasQuery ? notes : recentNotes}
    {recent}
    recentLoading={history.recentAnswers.some((a) => a.kind === 'pending')}
    onOpen={(key: string, hit: string | null) => {
      if (hasQuery) open(history.results, key, hit);
      else openConversation(key);
    }}
    onSimilar={(key: string, hit: string) => {
      void showSimilar(key, hit);
    }}
    onRefresh={() => {
      if (hasQuery) history.search(true);
      else history.loadRecent();
    }}
    {onClose}
  />
</ItemFullscreen>

<HistorySimilarSheet
  open={similarOpen}
  groups={similarViews}
  error={similarError}
  onOpen={(key: string, hit: string | null) => {
    if (similarGroups) open(similarGroups, key, hit);
  }}
  onClose={() => {
    similarOpen = false;
  }}
/>
