import type { AgentId, DirEntry, ItemId, ItemKind, WorkspaceId } from '@modelboard/shared';
import { splitPathInput } from './folderPath.ts';
import { fuzzyMatch } from './fuzzy.ts';

/** What a query searches: everything, or one kind narrowed by a prefix. */
export type OmniScope = 'all' | 'actions' | 'chats' | 'workspaces' | 'files' | 'history';

/** `>` actions, `@` chats, `#` workspaces and folders, `/` files, `!` text of earlier chats. */
export const OMNI_PREFIXES: Readonly<Record<string, OmniScope>> = {
  '>': 'actions',
  '@': 'chats',
  '#': 'workspaces',
  '/': 'files',
  '!': 'history',
};

export interface OmniQuery {
  readonly scope: OmniScope;
  /** The text to match, without the prefix. */
  readonly text: string;
}

export const parseOmniQuery = (input: string): OmniQuery => {
  const trimmed = input.trim();
  const scope = OMNI_PREFIXES[trimmed.charAt(0)];
  return scope ? { scope, text: trimmed.slice(1).trim() } : { scope: 'all', text: trimmed };
};

export type OmniAction =
  | 'newAgent'
  | 'newNote'
  | 'newFile'
  | 'newDiff'
  | 'zoomToWindow'
  | 'tidy'
  | 'reflow'
  | 'arrangeScreens'
  | 'openFolder';

/** What picking a result does. */
export type OmniTarget =
  | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId }
  /** A folder with no workspace yet: open it as one. */
  | { readonly kind: 'folder'; readonly path: string }
  /** A window on the shown board. */
  | { readonly kind: 'window'; readonly itemId: ItemId; readonly itemKind: ItemKind }
  /** A chat of the shown workspace without a window. */
  | { readonly kind: 'chat'; readonly agentId: AgentId }
  /** A path relative to the shown workspace's folder. */
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'action'; readonly action: OmniAction }
  /** The settings screen, at one of its sections or at the list of them (null). */
  | { readonly kind: 'settings'; readonly section: string | null }
  /** A new agent window with `text` as its unsent draft. */
  | { readonly kind: 'newChat'; readonly text: string }
  /** History search over the text of earlier chats, for `text`. */
  | { readonly kind: 'history'; readonly text: string }
  /** The Usage screen: token use and cost over time. */
  | { readonly kind: 'usage' };

export interface OmniCandidate {
  /** Unique among the candidates. */
  readonly key: string;
  readonly target: OmniTarget;
  readonly title: string;
  /** A second line such as a path; matched too, with less weight. */
  readonly detail: string | null;
  /** Belongs to the shown workspace (or is it). */
  readonly current: boolean;
  /** Last activity in ms since the epoch, for the recent list; null keeps it out of that list. */
  readonly recentAt: number | null;
  /**
   * Set when the candidate matched somewhere the title and detail don't show, such as message
   * text on the server: it stays in the results with this score when they don't match.
   */
  readonly matchedScore?: number;
}

export interface OmniResult {
  readonly candidate: OmniCandidate;
  readonly score: number;
  /** Matched character indices in the title and the detail. */
  readonly titleHits: readonly number[];
  readonly detailHits: readonly number[];
}

export interface OmniOptions {
  readonly limit: number;
  /** A workspace is shown, so a "New chat" row can end the list. */
  readonly canCreateChat: boolean;
}

const RECENT_CHATS = 6;
const RECENT_WORKSPACES = 6;
const CURRENT_BONUS = 4;
const DETAIL_PENALTY = 3;
const KIND_WEIGHT: Readonly<Record<OmniTarget['kind'], number>> = {
  workspace: 2,
  window: 2,
  chat: 1,
  action: 1,
  settings: 1,
  usage: 1,
  file: 0,
  newChat: 0,
  history: 0,
  folder: -4,
};

const isChat = (target: OmniTarget): boolean =>
  target.kind === 'chat' || (target.kind === 'window' && target.itemKind === 'agent');

const inScope = (target: OmniTarget, scope: OmniScope): boolean => {
  switch (scope) {
    case 'all':
      return target.kind !== 'newChat' && target.kind !== 'history';
    case 'actions':
      return target.kind === 'action' || target.kind === 'settings' || target.kind === 'usage';
    case 'chats':
      return isChat(target);
    case 'workspaces':
      return target.kind === 'workspace' || target.kind === 'folder';
    case 'files':
      return target.kind === 'file';
    case 'history':
      return false;
  }
};

const unmatched = (candidate: OmniCandidate): OmniResult => ({
  candidate,
  score: 0,
  titleHits: [],
  detailHits: [],
});

const byRecent = (a: OmniCandidate, b: OmniCandidate): number =>
  (b.recentAt ?? 0) - (a.recentAt ?? 0);

/** What an empty query lists: recent chats and workspaces, or everything of the scope. */
const emptyResults = (
  scope: OmniScope,
  candidates: readonly OmniCandidate[],
): readonly OmniCandidate[] => {
  if (scope === 'all') {
    const recent = candidates.filter((c) => c.recentAt !== null);
    const chats = recent.filter((c) => c.current && isChat(c.target)).sort(byRecent);
    const workspaces = recent
      .filter((c) => !c.current && c.target.kind === 'workspace')
      .sort(byRecent);
    return [...chats.slice(0, RECENT_CHATS), ...workspaces.slice(0, RECENT_WORKSPACES)];
  }
  const listed = candidates.filter((c) => inScope(c.target, scope) && c.target.kind !== 'folder');
  return scope === 'chats' || scope === 'workspaces' ? listed.sort(byRecent) : listed;
};

const score = (text: string, candidate: OmniCandidate): OmniResult | null => {
  const title = fuzzyMatch(text, candidate.title);
  const detail = candidate.detail === null ? null : fuzzyMatch(text, candidate.detail);
  const titleScore = title?.score ?? Number.NEGATIVE_INFINITY;
  const detailScore = (detail?.score ?? Number.NEGATIVE_INFINITY) - DETAIL_PENALTY;
  let best = Math.max(titleScore, detailScore);
  if (best === Number.NEGATIVE_INFINITY) {
    if (candidate.matchedScore === undefined) return null;
    best = candidate.matchedScore;
  }
  const useTitle = titleScore >= detailScore;
  return {
    candidate,
    score: best + (candidate.current ? CURRENT_BONUS : 0) + KIND_WEIGHT[candidate.target.kind],
    titleHits: useTitle ? (title?.indices ?? []) : [],
    detailHits: useTitle ? [] : (detail?.indices ?? []),
  };
};

/**
 * One ranked list for the query: the best fuzzy matches of title or detail, the shown
 * workspace's things ahead of comparable matches elsewhere, then "New chat" with the text and
 * "Search chat text" for it.
 * Candidates from slower sources (the server) can be appended and ranked again.
 */
export const rankOmni = (
  query: OmniQuery,
  candidates: readonly OmniCandidate[],
  options: OmniOptions,
): OmniResult[] => {
  const results =
    query.text === ''
      ? emptyResults(query.scope, candidates).slice(0, options.limit).map(unmatched)
      : candidates
          .filter((c) => inScope(c.target, query.scope))
          .flatMap((c) => score(query.text, c) ?? [])
          .sort(
            (a, b) =>
              b.score - a.score ||
              a.candidate.title.length - b.candidate.title.length ||
              (a.candidate.key < b.candidate.key ? -1 : 1),
          )
          .slice(0, options.limit);
  const textRows = query.text !== '' && (query.scope === 'all' || query.scope === 'chats');
  const rows = [...results];
  if (textRows && options.canCreateChat) {
    rows.push(
      unmatched({
        key: 'new-chat',
        target: { kind: 'newChat', text: query.text },
        title: query.text,
        detail: null,
        current: true,
        recentAt: null,
      }),
    );
  }
  if (textRows || (query.scope === 'history' && query.text !== '')) {
    rows.push(
      unmatched({
        key: 'history',
        target: { kind: 'history', text: query.text },
        title: query.text,
        detail: null,
        current: false,
        recentAt: null,
      }),
    );
  }
  return rows;
};

const MAX_SIBLING_SOURCES = 8;

const parentFolder = (path: string): string | null => {
  const slash = path.replace(/\/+$/, '').lastIndexOf('/');
  return slash > 0 ? path.slice(0, slash) : null;
};

/** A typed `~/…` path (or `/…` after `#`): the folder it points into. */
export const typedFolder = (query: OmniQuery, homeDir: string): string | null => {
  if (homeDir === '' || (query.scope !== 'all' && query.scope !== 'workspaces')) return null;
  const pathLike =
    query.text.startsWith('~') || (query.scope === 'workspaces' && query.text.startsWith('/'));
  return pathLike ? splitPathInput(query.text, homeDir).dir : null;
};

/**
 * The folders whose sub-folders may be opened as workspaces: the home folder, the folders
 * holding the most recent workspaces, and a typed folder. The same while the typed path stays
 * in one folder, so the box asks the server only a few times.
 */
export const folderSources = (
  workspacePaths: readonly string[],
  homeDir: string,
  query: OmniQuery,
): string[] => {
  const sources = new Set<string>();
  if (homeDir !== '') sources.add(homeDir);
  for (const path of workspacePaths) {
    if (sources.size > MAX_SIBLING_SOURCES) break;
    const parent = parentFolder(path);
    if (parent !== null) sources.add(parent);
  }
  const typed = typedFolder(query, homeDir);
  if (typed !== null) sources.add(typed);
  return [...sources];
};

/** Listed folders that no workspace has yet, once each. */
export const folderCandidates = (
  folders: Iterable<Pick<DirEntry, 'name' | 'path'>>,
  workspacePaths: ReadonlySet<string>,
  displayPath: (path: string) => string,
): OmniCandidate[] => {
  const seen = new Set(workspacePaths);
  const candidates: OmniCandidate[] = [];
  for (const folder of folders) {
    if (seen.has(folder.path)) continue;
    seen.add(folder.path);
    candidates.push({
      key: `folder:${folder.path}`,
      target: { kind: 'folder', path: folder.path },
      title: folder.name,
      detail: displayPath(folder.path),
      current: false,
      recentAt: null,
    });
  }
  return candidates;
};
