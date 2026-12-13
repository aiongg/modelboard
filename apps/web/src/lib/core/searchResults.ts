import { ItemId } from '@modelboard/shared';
import type { ProjectColor, SearchHit } from '@modelboard/shared';
import type { NavItemView, SearchResultView } from '../../components/types.ts';

/** What a hit of a task or chat is shown as, and the project and number a card's task has. */
export interface HitResolver {
  /** The row of a task or chat hit; undefined when its task or chat is not known here. */
  row(hit: SearchHit): NavItemView | undefined;
  /** The task a card hit belongs to. */
  task(hit: SearchHit): { projectKey: string; color: ProjectColor; number: number } | undefined;
}

/**
 * The search results: the rows the local key and title match found, now, then the server's hits
 * that are not among them. A server hit on a row already shown only adds its snippet. Local rows
 * keep their order so typing does not shuffle them; hits keep the server's (best first).
 */
export const mergeSearchResults = (
  local: readonly NavItemView[],
  hits: readonly SearchHit[],
  resolver: HitResolver,
): SearchResultView[] => {
  const results = new Map<string, SearchResultView>();
  for (const item of local) results.set(item.id, { kind: 'row', id: item.id, item, snippet: '' });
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
        number: task.number,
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
  return [...results.values()];
};

/**
 * One list from several machines' answers, each best first: their first hits, then their second
 * hits, and so on. Scores compare only within one machine.
 */
export const interleaveHits = (groups: readonly (readonly SearchHit[])[]): SearchHit[] => {
  const longest = Math.max(0, ...groups.map((g) => g.length));
  const merged: SearchHit[] = [];
  for (let i = 0; i < longest; i++) {
    for (const group of groups) {
      const hit = group[i];
      if (hit) merged.push(hit);
    }
  }
  return merged;
};
