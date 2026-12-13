<script lang="ts">
  import type { MachineId } from '@modelboard/shared';
  import { onDestroy, onMount } from 'svelte';
  import HistoryReader from '../components/organisms/HistoryReader.svelte';
  import HistorySimilarSheet from '../components/organisms/HistorySimilarSheet.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type {
    HistoryChunkView,
    HistoryGroupView,
    HistoryHeaderView,
    HistoryLinkView,
  } from '../components/types.ts';
  import {
    chunkRef,
    extendRange,
    formatHistoryDate,
    formatTokens,
    messageRoles,
    historyProjectFolder,
    ROLE_LABELS,
    type ChunkRange,
  } from '../lib/core/history.ts';
  import { historyPath, historyReaderPath } from '../lib/routing/routes.ts';
  import {
    getHistoryStore,
    getMachinesStore,
    getRouter,
    getProjectsStore,
  } from '../lib/state/context.ts';
  import { hitGroupView, hitTarget, machineName, type ContinueRequest } from './historyViews.ts';

  interface Props {
    machine: MachineId | null;
    conversationId: string;
    at: number | null;
    /** Starts a chat in the project folder with the text and file as its draft. */
    onContinue: (request: ContinueRequest) => Promise<void>;
  }

  let { machine, conversationId, at, onContinue }: Props = $props();

  const history = getHistoryStore();
  const machines = getMachinesStore();
  const projects = getProjectsStore();
  const router = getRouter();

  // The shell remounts this page for each route, so these never change.
  // svelte-ignore state_referenced_locally
  const reader = history.reader(machine, conversationId, at);
  const similar = history.similarSearch();

  onMount(() => {
    void reader.load();
  });
  onDestroy(() => {
    reader.dispose();
  });

  function openConversation(id: string, seq: number | null = null) {
    router.navigate(historyReaderPath(machine, id, seq));
  }

  const link = (
    key: string,
    label: string,
    detail: string,
    open: (() => void) | undefined,
  ): HistoryLinkView => ({ key, label, detail, onOpen: open });

  const header = $derived.by((): HistoryHeaderView | null => {
    const c = reader.header;
    if (c === null) return null;
    const models = Object.keys(c.byModel).filter((m) => m !== '');
    const span =
      c.start === null
        ? ''
        : `${formatHistoryDate(c.start)}${c.end && formatHistoryDate(c.end) !== formatHistoryDate(c.start) ? ` – ${formatHistoryDate(c.end)}` : ''}`;
    const stats = [
      { label: 'When', value: span },
      { label: 'Turns', value: c.turns > 0 ? String(c.turns) : '' },
      { label: 'Tokens', value: formatTokens(c.tokens) },
      {
        label: models.length > 1 ? 'Models' : 'Model',
        value: models.join(', ') || (c.model ?? ''),
      },
      { label: 'Compactions', value: c.compactions.length > 0 ? String(c.compactions.length) : '' },
      { label: 'Branch', value: c.branch ?? '' },
      { label: 'Pull requests', value: c.prs.map((pr) => `#${String(pr.n)}`).join(', ') },
    ].filter((s) => s.value !== '');
    const chain = (links: typeof c.earlier) =>
      links.map((l) =>
        link(
          l.id,
          l.title ?? l.id,
          [l.via, formatHistoryDate(l.start)].filter(Boolean).join(' · '),
          l.indexed
            ? () => {
                openConversation(l.id);
              }
            : undefined,
        ),
      );
    return {
      title: c.title,
      facts: [
        c.project?.name ?? '',
        c.worktree ? `worktree ${c.worktree}` : '',
        c.accounts.join(', '),
        machines.list.length > 0 ? machineName(machines, machine) : '',
      ].filter((f) => f !== ''),
      stats,
      earlier: chain(c.earlier),
      later: chain(c.later),
      subagents: c.subagents.map((s) =>
        link(
          s.id,
          s.description || s.id,
          [s.type, s.model, formatTokens(s.tokens)].filter(Boolean).join(' · '),
          () => {
            openConversation(s.id);
          },
        ),
      ),
      parent:
        c.parent === null
          ? null
          : link(c.parent, 'Open the main conversation', '', () => {
              if (c.parent) openConversation(c.parent);
            }),
      missing: c.missing,
    };
  });

  let selection = $state<ChunkRange | null>(null);

  const chunks = $derived.by((): HistoryChunkView[] => {
    const roles = messageRoles(reader.chunks);
    return reader.chunks.map((chunk, c) => ({
      seq: chunk.seq,
      time:
        chunk.ts === null
          ? ''
          : new Date(chunk.ts).toLocaleString(undefined, {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            }),
      messages: chunk.messages.map((message, m) => {
        const role = roles[c]?.[m] ?? null;
        return {
          role,
          label: role === null ? 'Continued' : ROLE_LABELS[role],
          cont: message.cont && (c > 0 || m > 0),
          text: message.text,
        };
      }),
      tools: Object.entries(chunk.tools).map(([name, count]) =>
        count > 1 ? `${name} ×${String(count)}` : name,
      ),
      hit: chunk.seq === at,
      selected: selection !== null && chunk.seq >= selection.from && chunk.seq <= selection.to,
    }));
  });

  function back() {
    if (router.from !== null) router.back();
    else router.navigate(historyPath(), { replace: true });
  }

  // Continue: a new chat in the project folder, the conversation attached as a file.
  const folder = $derived.by(() => {
    const key = reader.header?.project?.key;
    return key === undefined ? null : historyProjectFolder(key, projects.homeDirOf(machine));
  });
  const continueNote = $derived(
    reader.continueError ??
      (reader.header !== null && folder === null
        ? 'This conversation has no project folder to continue in.'
        : null),
  );

  function continueChat() {
    const dir = folder;
    if (dir === null) return;
    void reader.continueWith(selection, (text, file) =>
      onContinue({ machine, folder: dir, text, file }),
    );
  }

  const similarViews = $derived<HistoryGroupView[] | null>(
    similar.groups?.map((g) => hitGroupView(g, null)) ?? null,
  );
</script>

<ItemFullscreen>
  <HistoryReader
    {header}
    error={reader.error}
    {chunks}
    before={reader.first}
    after={reader.next === null ? 0 : Math.max(0, reader.total - reader.next)}
    loadingEarlier={reader.loadingEarlier}
    loadingLater={reader.loadingLater}
    pageError={reader.pageError}
    onEarlier={() => {
      void reader.earlier();
    }}
    onLater={() => {
      void reader.later();
    }}
    onSimilar={(seq: number) => {
      void similar.show(machine, chunkRef(conversationId, seq));
    }}
    onSelect={(seq: number) => {
      selection =
        selection?.from === seq && selection.to === seq ? null : extendRange(selection, seq);
    }}
    selection={selection === null
      ? null
      : selection.from === selection.to
        ? `part ${String(selection.from + 1)}`
        : `parts ${String(selection.from + 1)}–${String(selection.to + 1)}`}
    onClearSelection={() => {
      selection = null;
    }}
    onContinue={folder === null ? undefined : continueChat}
    {continueNote}
    continuing={reader.continuing}
    onBack={back}
    onRetry={() => {
      void reader.load();
    }}
  />
</ItemFullscreen>

<HistorySimilarSheet
  open={similar.open}
  groups={similarViews}
  error={similar.error}
  onOpen={(key: string, hit: string | null) => {
    const group = similar.groups?.find((g) => g.key === key);
    if (!group) return;
    const target = hitTarget(group, hit);
    similar.close();
    router.navigate(historyReaderPath(target.machine, target.id, target.at));
  }}
  onClose={() => {
    similar.close();
  }}
/>
