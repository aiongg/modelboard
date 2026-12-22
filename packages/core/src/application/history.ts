import { basename, resolve } from 'node:path';
import { tildify, toTimestamp, untildify } from '@modelboard/shared';
import type {
  HighlightedText,
  HistoryAccountsResponse,
  HistoryChunksQuery,
  HistoryChunksResponse,
  HistoryConversation,
  HistoryConversationResponse,
  HistoryConversationSummary,
  HistoryConversationsQuery,
  HistoryConversationsResponse,
  HistoryHitGroup,
  HistoryProject,
  HistoryProjectsResponse,
  HistorySearchMode,
  HistorySearchQuery,
  HistorySearchResponse,
  HistorySimilarQuery,
  HistorySimilarResponse,
  HistoryUsageCost,
  HistoryUsageQuery,
  HistoryUsageResponse,
  Timestamp,
} from '@modelboard/shared';
import { SemanticUnavailableError, UnavailableError } from '../domain/errors.ts';
import type { AccountDirectory } from '../domain/ports.ts';
import type {
  AccountUuidReader,
  IndexFilters,
  IndexHit,
  IndexHits,
  IndexSummary,
  HistoryProjectFolder,
  SemanticSearch,
  TranscriptIndex,
} from '../domain/transcript-index.ts';

export interface HistoryDeps {
  index: TranscriptIndex;
  /** Null: meaning-based search is turned off. */
  semantic: SemanticSearch | null;
  projectFolders: HistoryProjectFolder;
  accounts: AccountDirectory;
  accountUuids: AccountUuidReader;
  homeDir: string;
  /** Folders project names are shown relative to, outermost first wins. */
  roots: readonly string[];
}

const PER_SESSION = 3;

const OPEN = '«';
const CLOSE = '»';

/** A snippet with matched words between « and », as ranges over the text without the marks. */
export const highlighted = (snippet: string): HighlightedText => {
  let text = '';
  const highlights: [number, number][] = [];
  let start: number | null = null;
  for (const ch of snippet) {
    if (ch === OPEN && start === null) start = text.length;
    else if (ch === CLOSE && start !== null) {
      if (text.length > start) highlights.push([start, text.length]);
      start = null;
    } else text += ch;
  }
  if (start !== null && text.length > start) highlights.push([start, text.length]);
  return { text, highlights };
};

const ts = (value: string | null | undefined): Timestamp | null => {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : toTimestamp(new Date(t));
};

/** Two usages added up; `a` missing counts as none. */
const addCost = (a: HistoryUsageCost | undefined, b: HistoryUsageCost): HistoryUsageCost =>
  a === undefined
    ? { ...b }
    : {
        calls: a.calls + b.calls,
        input: a.input + b.input,
        output: a.output + b.output,
        cacheRead: a.cacheRead + b.cacheRead,
        cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
        cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
        tokens: a.tokens + b.tokens,
        cost: a.cost + b.cost,
        unpricedTokens: a.unpricedTokens + b.unpricedTokens,
      };

export const makeHistoryUseCases = (deps: HistoryDeps) => {
  const { index, semantic, projectFolders, accounts, accountUuids, homeDir } = deps;
  const home = resolve(homeDir);
  const keyOf = (path: string): string => tildify(path, home);
  const rootPrefixes = [...new Set(deps.roots.map((r) => resolve(untildify(r, home))))]
    .filter((r) => r !== home)
    .sort((a, b) => a.length - b.length);

  /** Relative to a configured root (outermost first), else the ~ form of the path. */
  const nameOf = (path: string): string => {
    for (const r of rootPrefixes) if (path.startsWith(`${r}/`)) return path.slice(r.length + 1);
    return keyOf(path);
  };

  const projectOf = (path: string): HistoryProject => ({
    key: keyOf(path),
    name: nameOf(path),
    folder: basename(path) || path,
  });

  const projectRef = async (
    cwd: string | null,
  ): Promise<{ project: HistoryProject | null; worktree: string | null }> => {
    if (!cwd) return { project: null, worktree: null };
    const path = await projectFolders.fold(cwd);
    return { project: projectOf(path), worktree: cwd === path ? null : keyOf(cwd) };
  };

  /** Account UUID → name and name → UUIDs, for the accounts this machine has. */
  const accountMap = async () => {
    const list = await accounts.list().catch(() => []);
    const uuids = await Promise.all(
      list.map(async (a) => {
        const dir = await accounts.configDir(a.name).catch(() => null);
        return dir === null ? null : accountUuids.uuidOf(dir);
      }),
    );
    const byUuid = new Map<string, string>();
    const byName = new Map<string, string[]>();
    list.forEach((a, i) => {
      const u = uuids[i];
      if (!u || byUuid.has(u)) return;
      byUuid.set(u, a.name);
      byName.set(a.name, [...(byName.get(a.name) ?? []), u]);
    });
    return { byUuid, byName };
  };

  const cwdsOfProject = async (key: string): Promise<string[]> => {
    const path = untildify(key, home);
    const cwds = (await index.mainCwds()).map((c) => c.cwd);
    const folded = await Promise.all(cwds.map((c) => projectFolders.fold(c)));
    return cwds.filter((_, i) => folded[i] === path);
  };

  const filtersOf = async (q: {
    project?: string | undefined;
    account?: string | undefined;
    since?: string | undefined;
    until?: string | undefined;
    scope: 'all' | 'main';
  }): Promise<IndexFilters> => ({
    cwds: q.project === undefined ? null : await cwdsOfProject(q.project),
    accountUuids:
      q.account === undefined ? null : ((await accountMap()).byName.get(q.account) ?? []),
    since: q.since ?? null,
    until: q.until ?? null,
    mainOnly: q.scope === 'main',
  });

  /** Hits grouped by conversation, in the order of each conversation's best hit. */
  const groupHits = async (hits: readonly IndexHit[]): Promise<HistoryHitGroup[]> => {
    const sids = [...new Set(hits.map((x) => x.sessionId))];
    const [refs, { byUuid }] = await Promise.all([index.conversationRefs(sids), accountMap()]);
    const bySession = new Map(refs.map((r) => [r.sessionId, r]));
    const places = new Map(
      await Promise.all(
        sids.map(async (sid) => [sid, await projectRef(bySession.get(sid)?.cwd ?? null)] as const),
      ),
    );
    const groups = new Map<string, HistoryHitGroup>();
    for (const x of hits) {
      let g = groups.get(x.sessionId);
      if (!g) {
        const r = bySession.get(x.sessionId);
        g = {
          id: x.sessionId,
          title: r?.title ?? '',
          ...(places.get(x.sessionId) ?? { project: null, worktree: null }),
          account: r?.accountUuid ? (byUuid.get(r.accountUuid) ?? null) : null,
          start: ts(r?.firstTs),
          hits: [],
        };
        groups.set(x.sessionId, g);
      }
      g.hits.push({
        ref: x.ref,
        seq: x.seq,
        ts: ts(x.ts),
        agent: x.agentId ? { id: x.agentId, type: x.agentType } : null,
        snippet: highlighted(x.snippet),
        score: x.score,
      });
    }
    return [...groups.values()];
  };

  const accountNames = (uuids: readonly string[], byUuid: Map<string, string>): string[] => [
    ...new Set(uuids.map((u) => byUuid.get(u) ?? 'unknown')),
  ];

  const summaryOf = async (
    s: IndexSummary,
    byUuid: Map<string, string>,
  ): Promise<HistoryConversationSummary> => ({
    id: s.id,
    title: s.title,
    ...(await projectRef(s.cwd)),
    start: ts(s.firstTs),
    end: ts(s.lastTs),
    durationMs: s.durationMs,
    turns: s.turns,
    accounts: accountNames(s.accountUuids, byUuid),
    model: s.model,
    branch: s.branch,
    prs: s.prs,
    tokens: s.tokens,
    subagentTokens: s.subagentTokens,
    usage: s.usage,
    missing: s.missing,
  });

  return {
    search: async (q: HistorySearchQuery): Promise<HistorySearchResponse> => {
      const indexedAt = ts(await index.indexedAt());
      const filters = await filtersOf(q);
      let ran: HistorySearchMode = 'fts';
      let note: string | null = null;
      let found: IndexHits | null = null;
      if (q.mode !== 'fts') {
        if (!(await index.hasEmbeddings())) note = 'no embeddings yet; showing keyword results';
        else if (!semantic) {
          note = 'meaning-based search is turned off; showing keyword results';
        } else {
          try {
            found = await semantic.search({
              query: q.q,
              mode: q.mode,
              limit: q.limit,
              perSession: PER_SESSION,
              filters,
            });
            ran = q.mode;
          } catch (err) {
            if (!(err instanceof SemanticUnavailableError)) throw err;
            note = `meaning-based search is unavailable (${err.message}); showing keyword results`;
          }
        }
      }
      found ??= await index.keywordSearch(q.q, filters, {
        limit: q.limit,
        perSession: PER_SESSION,
      });
      return {
        query: q.q,
        mode: ran,
        note: [note, found.note].filter(Boolean).join('; ') || null,
        indexedAt,
        conversations: await groupHits(found.hits),
      };
    },

    similar: async (q: HistorySimilarQuery): Promise<HistorySimilarResponse> => {
      const indexedAt = ts(await index.indexedAt());
      const filters = await filtersOf(q);
      if (!(await index.hasEmbeddings())) throw new UnavailableError('no embeddings yet');
      if (!semantic) throw new UnavailableError('meaning-based search is turned off');
      let found: IndexHits;
      try {
        found = await semantic.similar(q.ref, filters, q.limit);
      } catch (err) {
        if (!(err instanceof SemanticUnavailableError)) throw err;
        throw new UnavailableError(`meaning-based search is unavailable: ${err.message}`);
      }
      return { ref: q.ref, indexedAt, conversations: await groupHits(found.hits) };
    },

    conversations: async (q: HistoryConversationsQuery): Promise<HistoryConversationsResponse> => {
      const indexedAt = ts(await index.indexedAt());
      const map = await accountMap();
      const page = await index.conversations({
        cwds: q.project === undefined ? null : await cwdsOfProject(q.project),
        accountUuids: q.account === undefined ? null : (map.byName.get(q.account) ?? []),
        before: q.before ?? null,
        limit: q.limit,
      });
      return {
        indexedAt,
        conversations: await Promise.all(page.conversations.map((s) => summaryOf(s, map.byUuid))),
        next: page.next,
      };
    },

    conversation: async (id: string): Promise<HistoryConversationResponse> => {
      const indexedAt = ts(await index.indexedAt());
      const [c, { byUuid }] = await Promise.all([index.conversation(id), accountMap()]);
      const conversation: HistoryConversation = {
        ...(await summaryOf(c, byUuid)),
        parent: c.parent,
        agentType: c.agentType,
        byModel: c.byModel,
        compactions: c.compactions.map((x) => ({ ts: ts(x.ts), preTokens: x.preTokens })),
        chunks: c.chunks,
        context: c.context,
        earlier: c.earlier.map((l) => ({ ...l, start: ts(l.start) })),
        later: c.later.map((l) => ({ ...l, start: ts(l.start) })),
        subagents: c.subagents.map((s) => ({ ...s, start: ts(s.start), end: ts(s.end) })),
      };
      return { indexedAt, conversation };
    },

    chunks: async (id: string, q: HistoryChunksQuery): Promise<HistoryChunksResponse> => {
      const page = await index.chunks(id, q.from, q.limit);
      return { ...page, chunks: page.chunks.map((c) => ({ ...c, ts: ts(c.ts) })) };
    },

    projects: async (): Promise<HistoryProjectsResponse> => {
      const indexedAt = ts(await index.indexedAt());
      const cwds = await index.mainCwds();
      const folded = await Promise.all(cwds.map((c) => projectFolders.fold(c.cwd)));
      const by = new Map<string, { last: string | null; conversations: number }>();
      cwds.forEach((c, i) => {
        const path = folded[i] ?? c.cwd;
        const p = by.get(path) ?? { last: null, conversations: 0 };
        if (c.lastTs && (p.last === null || c.lastTs > p.last)) p.last = c.lastTs;
        p.conversations += c.conversations;
        by.set(path, p);
      });
      const list = [...by].map(([path, p]) => ({
        ...projectOf(path),
        lastActivity: ts(p.last),
        conversations: p.conversations,
      }));
      list.sort(
        (a, b) =>
          (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '') ||
          a.name.localeCompare(b.name),
      );
      return { indexedAt, projects: list };
    },

    usage: async (q: HistoryUsageQuery): Promise<HistoryUsageResponse> => {
      const [indexedAt, map] = await Promise.all([index.indexedAt(), accountMap()]);
      const r = await index.usage({
        cwds: q.project === undefined ? null : await cwdsOfProject(q.project),
        accountUuids: q.account === undefined ? null : (map.byName.get(q.account) ?? []),
        since: q.since ?? null,
        until: q.until ?? null,
      });
      const cwds = [...new Set([...r.cwds, ...r.conversations].map((c) => c.cwd))];
      const projectOfCwd = new Map(
        await Promise.all(cwds.map(async (cwd) => [cwd, (await projectRef(cwd)).project] as const)),
      );
      const accountRows = new Map<string, HistoryUsageCost>();
      for (const a of r.accounts) {
        const name = map.byUuid.get(a.uuid) ?? 'unknown';
        accountRows.set(name, addCost(accountRows.get(name), a.usage));
      }
      // Worktrees and folders of one project fold into one row.
      const projectRows = new Map<
        string,
        { project: HistoryProject | null; usage: HistoryUsageCost }
      >();
      for (const c of r.cwds) {
        const project = projectOfCwd.get(c.cwd) ?? null;
        const key = project?.key ?? '';
        const row = projectRows.get(key);
        projectRows.set(key, { project, usage: addCost(row?.usage, c.usage) });
      }
      const byTokens = (a: { usage: HistoryUsageCost }, b: { usage: HistoryUsageCost }) =>
        b.usage.tokens - a.usage.tokens;
      return {
        indexedAt: ts(indexedAt),
        pricesAsOf: r.pricesAsOf,
        totals: r.totals,
        subagents: r.subagents,
        days: r.days,
        // Built from the database's UTC hours, so each one parses.
        hours: r.hours.map((h) => ({ ...h, hour: toTimestamp(new Date(h.hour)) })),
        models: r.models,
        accounts: [...accountRows].map(([name, usage]) => ({ name, usage })).sort(byTokens),
        projects: [...projectRows.values()].sort(byTokens),
        agentTypes: r.agentTypes,
        conversations: r.conversations.map((c) => ({
          id: c.sessionId,
          title: c.title,
          project: projectOfCwd.get(c.cwd) ?? null,
          start: ts(c.firstTs),
          end: ts(c.lastTs),
          turns: c.turns,
          usage: c.usage,
        })),
      };
    },

    accounts: async (): Promise<HistoryAccountsResponse> => {
      const { byName } = await accountMap();
      return { accounts: [...byName.keys()].map((name) => ({ name })) };
    },
  };
};

export type HistoryUseCases = ReturnType<typeof makeHistoryUseCases>;
