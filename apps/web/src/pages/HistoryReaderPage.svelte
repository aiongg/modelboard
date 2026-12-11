<script lang="ts">
  import { UPLOAD_MAX_BYTES, type MachineId } from '@modelboard/shared';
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
    conversationFileName,
    conversationMarkdown,
    extendRange,
    formatHistoryDate,
    formatTokens,
    messageRoles,
    projectFolder,
    ROLE_LABELS,
    type ChunkRange,
    type MergedHitGroup,
  } from '../lib/core/history.ts';
  import { errorMessage } from '../lib/ports/errors.ts';
  import { historyPath, historyReaderPath } from '../lib/routing/routes.ts';
  import {
    getHistoryStore,
    getMachinesStore,
    getRouter,
    getWorkspacesStore,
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
  const workspaces = getWorkspacesStore();
  const router = getRouter();

  // The shell remounts this page for each route, so these never change.
  // svelte-ignore state_referenced_locally
  const reader = history.reader(machine, conversationId, at);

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
    return key === undefined ? null : projectFolder(key, workspaces.homeDirOf(machine));
  });
  let continuing = $state(false);
  let continueError = $state<string | null>(null);
  const continueNote = $derived(
    continueError ??
      (reader.header !== null && folder === null
        ? 'This conversation has no project folder to continue in.'
        : null),
  );

  async function continueChat() {
    const c = reader.header;
    if (c === null || folder === null) return;
    continuing = true;
    continueError = null;
    try {
      const range = selection;
      const text = conversationMarkdown(c, range ? reader.chunks : await reader.all(), range);
      const file = new File([text], conversationFileName(c.title, range), {
        type: 'text/markdown',
      });
      if (file.size > UPLOAD_MAX_BYTES) {
        continueError =
          'This conversation is too long to attach; select the part to continue from.';
        return;
      }
      const part = range ? 'Part of an earlier conversation' : 'An earlier conversation';
      await onContinue({
        machine,
        folder,
        text: `${part}, "${c.title}", is attached as context.\n\n`,
        file,
      });
    } catch (error) {
      continueError = `Couldn't continue: ${errorMessage(error)}`;
    } finally {
      continuing = false;
    }
  }

  let similarOpen = $state(false);
  let similarGroups = $state.raw<MergedHitGroup[] | null>(null);
  let similarError = $state<string | null>(null);
  let similarRun = 0;
  const similarViews = $derived<HistoryGroupView[] | null>(
    similarGroups?.map((g) => hitGroupView(g, null)) ?? null,
  );

  async function showSimilar(seq: number) {
    const run = ++similarRun;
    similarOpen = true;
    similarGroups = null;
    similarError = null;
    try {
      const groups = await history.similar(machine, chunkRef(conversationId, seq));
      if (run === similarRun) similarGroups = groups;
    } catch (error) {
      if (run === similarRun) similarError = errorMessage(error);
    }
  }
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
    onEarlier={() => reader.earlier()}
    onLater={() => reader.later()}
    onSimilar={(seq: number) => {
      void showSimilar(seq);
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
    onContinue={folder === null
      ? undefined
      : () => {
          void continueChat();
        }}
    {continueNote}
    {continuing}
    onBack={back}
    onRetry={() => {
      void reader.load();
    }}
  />
</ItemFullscreen>

<HistorySimilarSheet
  open={similarOpen}
  groups={similarViews}
  error={similarError}
  onOpen={(key: string, hit: string | null) => {
    const group = similarGroups?.find((g) => g.key === key);
    if (!group) return;
    const target = hitTarget(group, hit);
    similarOpen = false;
    router.navigate(historyReaderPath(target.machine, target.id, target.at));
  }}
  onClose={() => {
    similarOpen = false;
  }}
/>
