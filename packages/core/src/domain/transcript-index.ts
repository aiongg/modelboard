// The transcript index the history indexer (infrastructure/history/index-writer.ts) keeps: a separate SQLite file it owns and alone writes.
// Readers open it read-only. Ids here are the index's: Claude session ids and subagent ids.
// Account UUIDs and working directories are left for the caller to turn into names and projects.

/** Search filters. */
export interface IndexFilters {
  /** Exact working directories; an empty list matches nothing. null: any. */
  cwds: readonly string[] | null;
  /**
   * Conversations any of these accounts ran (by a session-owner record or a call); an empty
   * list matches nothing. null: any.
   */
  accountUuids: readonly string[] | null;
  /** YYYY-MM-DD: chunks from this date on. */
  since: string | null;
  /** YYYY-MM-DD: chunks up to the end of this date. */
  until: string | null;
  /** Leave out subagent transcripts. */
  mainOnly: boolean;
}

export interface IndexHit {
  /** `<agent id or session id>:<seq>`. */
  ref: string;
  sessionId: string;
  agentId: string | null;
  agentType: string | null;
  seq: number;
  /** As the transcript recorded it (ISO 8601). */
  ts: string | null;
  score: number;
  /** Text around the match, matched words between « and », cuts marked with …. */
  snippet: string;
}

export interface IndexHits {
  hits: IndexHit[];
  note: string | null;
}

/** What a search result shows of a conversation: its newest main file. */
export interface IndexConversationRef {
  sessionId: string;
  title: string;
  cwd: string | null;
  accountUuid: string | null;
  firstTs: string | null;
}

/** A main working directory and its conversations. */
export interface IndexCwd {
  cwd: string;
  lastTs: string | null;
  conversations: number;
}

export interface IndexUsage {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  tokens: number;
}

export interface IndexSummary {
  id: string;
  title: string;
  cwd: string | null;
  firstTs: string | null;
  lastTs: string | null;
  durationMs: number;
  turns: number;
  /** In order of first appearance. */
  accountUuids: string[];
  model: string | null;
  branch: string | null;
  prs: { n: number; url: string; repo: string | null }[];
  tokens: number;
  subagentTokens: number;
  usage: IndexUsage;
  missing: boolean;
}

export interface IndexLink {
  id: string;
  via: string | null;
  title: string | null;
  start: string | null;
  indexed: boolean;
}

export interface IndexConversation extends IndexSummary {
  parent: string | null;
  agentType: string | null;
  byModel: Record<string, IndexUsage>;
  compactions: { ts: string | null; preTokens: number | null }[];
  chunks: number;
  /** [epoch ms, tokens read] per call. */
  context: [number, number][];
  earlier: IndexLink[];
  later: IndexLink[];
  subagents: {
    id: string;
    type: string | null;
    description: string;
    model: string | null;
    start: string | null;
    end: string | null;
    tokens: number;
  }[];
}

export interface IndexChunks {
  id: string;
  total: number;
  from: number;
  next: number | null;
  chunks: {
    seq: number;
    ts: string | null;
    open: boolean;
    messages: {
      role: 'owner' | 'claude' | 'brief' | 'agent' | null;
      cont: boolean;
      text: string;
    }[];
    tools: Record<string, number>;
  }[];
}

/**
 * Read access to the transcript index. Every method rejects with UnavailableError while the
 * index is missing or from an older version, InvalidInputError for a malformed query or id, and
 * NotFoundError for a conversation the index lacks.
 */
export interface TranscriptIndex {
  /** When the last update finished. */
  indexedAt(): Promise<string | null>;
  /** Whether any chunk has a stored vector (meaning-based search needs them). */
  hasEmbeddings(): Promise<boolean>;
  /** Keyword search: chunks with all the terms, else any; best bm25 first, perSession at most. */
  keywordSearch(
    query: string,
    filters: IndexFilters,
    options: { limit: number; perSession: number },
  ): Promise<IndexHits>;
  /** The newest main file of each session. */
  conversationRefs(sessionIds: readonly string[]): Promise<IndexConversationRef[]>;
  mainCwds(): Promise<IndexCwd[]>;
  /** Main conversations, newest activity first, before the `before` cursor (a last_ts). */
  conversations(options: {
    cwds: readonly string[] | null;
    accountUuids: readonly string[] | null;
    before: string | null;
    limit: number;
  }): Promise<{ conversations: IndexSummary[]; next: string | null }>;
  conversation(id: string): Promise<IndexConversation>;
  /** Chunks from seq `from`, split into messages. */
  chunks(id: string, from: number, limit: number): Promise<IndexChunks>;
  /** Tokens and API-equivalent dollars of the calls the filters match. */
  usage(filters: IndexUsageFilters): Promise<IndexUsageReport>;
}

export interface IndexUsageFilters {
  /** Main conversations' exact working directories; an empty list matches nothing. null: any. */
  cwds: readonly string[] | null;
  /** Calls these accounts made; an empty list matches nothing. null: any. */
  accountUuids: readonly string[] | null;
  /** Local days YYYY-MM-DD, both inclusive. */
  since: string | null;
  until: string | null;
}

/** Usage with its API-equivalent dollars; unpriced models' tokens add nothing to `cost`. */
export interface IndexUsageCost extends IndexUsage {
  cost: number;
  unpricedTokens: number;
}

export interface IndexModelUsage {
  model: string;
  usage: IndexUsageCost;
}

/** Usage grouped as the Usage page shows it; account UUIDs and cwds are left to the caller. */
export interface IndexUsageReport {
  /** The date of the price table. */
  pricesAsOf: string;
  totals: IndexUsageCost;
  subagents: IndexUsageCost;
  /** Days with calls, oldest first. */
  days: {
    day: string;
    usage: IndexUsageCost;
    costByKind: { input: number; output: number; cacheRead: number; cacheWrite: number };
    families: Record<string, { tokens: number; cost: number }>;
  }[];
  /**
   * Hours with calls from 3 days before the range's last day (open: the newest call's) to 1
   * after it, oldest first. `hour` is a UTC instant.
   */
  hours: {
    hour: string;
    tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
    families: Record<string, number>;
  }[];
  /** Most tokens first, in every list. */
  models: IndexModelUsage[];
  /** '' for calls with no recorded account. */
  accounts: { uuid: string; usage: IndexUsageCost }[];
  /** By the main conversation's working directory. */
  cwds: { cwd: string | null; usage: IndexUsageCost }[];
  agentTypes: { type: string; usage: IndexUsageCost; models: IndexModelUsage[] }[];
  /** The costliest sessions, subagents included; most dollars first. */
  conversations: {
    sessionId: string;
    cwd: string | null;
    title: string;
    firstTs: string | null;
    lastTs: string | null;
    turns: number;
    usage: IndexUsageCost;
  }[];
}

/** A meaning-based search request, in the shape `embed.py serve` takes. */
export interface SemanticSearchRequest {
  query: string;
  mode: 'hybrid' | 'vec';
  limit: number;
  perSession: number;
  filters: IndexFilters;
}

/**
 * Meaning-based ranking from a model, which may be slow to start or missing. Both methods reject
 * with SemanticUnavailableError when it can't answer; callers fall back or report it.
 */
export interface SemanticSearch {
  search(request: SemanticSearchRequest): Promise<IndexHits>;
  /** Chunks nearest a stored chunk, the best of each other conversation. */
  similar(ref: string, filters: IndexFilters, limit: number): Promise<IndexHits>;
}

/** The folder a working directory's project lives in (worktrees fold into their repository). */
export interface HistoryProjectFolder {
  fold(cwd: string): Promise<string>;
}

/** A Claude account's UUID: `oauthAccount.accountUuid` in its config dir's `.claude.json`. */
export interface AccountUuidReader {
  uuidOf(configDir: string): Promise<string | null>;
}
