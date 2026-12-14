import { ItemId } from '@modelboard/shared';
import type {
  HighlightedText,
  HistoryHitGroup,
  MachineId,
  ProjectColor,
  SearchHit,
} from '@modelboard/shared';
import type { NavItemView, SearchResultView } from '../../components/types.ts';
import { highlightedRuns, parseChunkRef } from './history.ts';

/** A passage of an earlier conversation that matched; opens in the history reader at `seq`. */
export interface PassageHit {
  readonly machine: MachineId | null;
  /** The conversation or subagent the reader opens. */
  readonly conversationId: string;
  readonly seq: number;
  /** The conversation's title. */
  readonly title: string;
  readonly snippet: HighlightedText;
}

/** Each conversation's best passage, in the order the conversations were found. */
export const passagesOf = (
  machine: MachineId | null,
  groups: readonly HistoryHitGroup[],
): PassageHit[] =>
  groups.flatMap((group) => {
    const best = group.hits[0];
    const ref = best ? parseChunkRef(best.ref) : null;
    return best && ref
      ? [
          {
            machine,
            conversationId: ref.id,
            seq: ref.seq,
            title: group.title,
            snippet: best.snippet,
          },
        ]
      : [];
  });

/** What a hit of a task or chat is shown as, and the project and number a card's task has. */
export interface HitResolver {
  /** The row of a task or chat hit; undefined when its task or chat is not known here. */
  row(hit: SearchHit): NavItemView | undefined;
  /** The task a card hit belongs to. */
  task(hit: SearchHit): { projectKey: string; color: ProjectColor; path: string } | undefined;
}

/**
 * The search results: the rows the local key and title match found, now, then the server's hits
 * that are not among them. A server hit on a row already shown only adds its snippet. Local rows
 * keep their order so typing does not shuffle them; hits keep the server's (best first). Passages
 * of earlier conversations alternate with the hits, each source in its own order: their scores
 * do not compare with the server's.
 */
export const mergeSearchResults = (
  local: readonly NavItemView[],
  hits: readonly SearchHit[],
  resolver: HitResolver,
  passages: readonly PassageHit[] = [],
): SearchResultView[] => {
  const results = new Map<string, SearchResultView>();
  for (const item of local) results.set(item.id, { kind: 'row', id: item.id, item, snippet: '' });
  const localCount = results.size;
  for (const hit of hits) {
    if (hit.kind === 'card') {
      const task = resolver.task(hit);
      if (!task || hit.taskId === undefined) continue;
      const id = `card:${hit.id}`;
      if (results.has(id)) continue;
      results.set(id, {
        kind: 'card',
        id,
        cardId: ItemId.parse(hit.id),
        taskId: hit.taskId,
        projectKey: task.projectKey,
        color: task.color,
        path: task.path,
        title: hit.title,
        snippet: hit.snippet === hit.title ? '' : hit.snippet,
      });
      continue;
    }
    const item = resolver.row(hit);
    if (!item) continue;
    const shown = results.get(item.id);
    if (shown?.kind === 'row') {
      if (shown.snippet === '' && hit.snippet !== '' && hit.snippet !== item.title) {
        results.set(item.id, { ...shown, snippet: hit.snippet });
      }
    } else {
      const snippet = hit.snippet === item.title ? '' : hit.snippet;
      results.set(item.id, { kind: 'row', id: item.id, item, snippet });
    }
  }
  const all = [...results.values()];
  const passageViews = passages.map((p): SearchResultView => ({
    kind: 'passage',
    id: `passage:${p.machine ?? '-'}:${p.conversationId}:${String(p.seq)}`,
    machine: p.machine,
    conversationId: p.conversationId,
    seq: p.seq,
    title: p.title,
    runs: highlightedRuns(p.snippet),
  }));
  return [...all.slice(0, localCount), ...alternate(all.slice(localCount), passageViews)];
};

/** `a` and `b` taking turns, each in its own order. */
const alternate = <T>(a: readonly T[], b: readonly T[]): T[] => {
  const merged: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x !== undefined) merged.push(x);
    if (y !== undefined) merged.push(y);
  }
  return merged;
};

/**
 * One list from several machines' answers, each best first: their first hits, then their second
 * hits, and so on. Scores compare only within one machine.
 */
export const interleaveHits = <T>(groups: readonly (readonly T[])[]): T[] => {
  const longest = Math.max(0, ...groups.map((g) => g.length));
  const merged: T[] = [];
  for (let i = 0; i < longest; i++) {
    for (const group of groups) {
      const hit = group[i];
      if (hit) merged.push(hit);
    }
  }
  return merged;
};
