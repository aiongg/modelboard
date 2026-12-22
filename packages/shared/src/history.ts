import { z } from 'zod';
import { AccountName } from './agent.ts';
import { Timestamp } from './timestamps.ts';

// Chat history: search and a reader over the transcript index that the history indexer keeps
// (every Claude Code conversation on the machine, main sessions and subagents). Nothing here has
// an owned id, so the client names the machine with `?machine=<id>` (none: the hub's own) and
// adds that machine's id to what it shows.
//
// While the index is missing or from an older version, every endpoint answers 503 `unavailable`
// with a message the client can show as it is.

/** A main conversation's Claude session id (a UUID). */
export const HISTORY_CONVERSATION_ID = /^[0-9a-f][0-9a-f-]{34}[0-9a-f]$/;
/** A subagent's agent id, e.g. `a1b2c3d4e5`. */
export const HISTORY_AGENT_ID = /^a[0-9a-f]{6,40}$/;

/** A conversation in the index: a session UUID, or a subagent's agent id. */
export const HistoryConversationId = z
  .string()
  .refine((s) => HISTORY_CONVERSATION_ID.test(s) || HISTORY_AGENT_ID.test(s), {
    error: 'Must be a conversation UUID or a subagent id',
  });
export type HistoryConversationId = z.infer<typeof HistoryConversationId>;

/** One chunk of a conversation: `<conversation or subagent id>:<seq>`. */
export const HistoryChunkRef = z
  .string()
  .regex(/^[0-9a-f-]+:\d{1,9}$/)
  .refine((s) => HistoryConversationId.safeParse(s.slice(0, s.lastIndexOf(':'))).success, {
    error: 'Must be CONVERSATION:CHUNK or AGENT:CHUNK',
  });
export type HistoryChunkRef = z.infer<typeof HistoryChunkRef>;

/**
 * A project: the folder conversations ran in, with worktrees folded into their repository.
 * `~` or `~/…` under the home folder, else an absolute path.
 */
export const HistoryProjectKey = z
  .string()
  // eslint-disable-next-line no-control-regex
  .regex(/^(?:~|~\/[^\x00-\x1f]{1,400}|\/[^\x00-\x1f]{0,400})$/, {
    error: 'Must be ~, ~/… or an absolute path',
  });
export type HistoryProjectKey = z.infer<typeof HistoryProjectKey>;

/** A calendar date, YYYY-MM-DD. */
export const HistoryDay = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine((s) => !Number.isNaN(Date.parse(s)), { error: 'Must be a date as YYYY-MM-DD' });
export type HistoryDay = z.infer<typeof HistoryDay>;

/**
 * fts: keyword search (bm25). vec: meaning only. hybrid: both, merged. vec and hybrid fall back
 * to keywords, with a `note`, when the model can't answer within 20 s.
 */
export const HistorySearchMode = z.enum(['fts', 'hybrid', 'vec']);
export type HistorySearchMode = z.infer<typeof HistorySearchMode>;

/** all: main conversations and their subagents. main: main conversations only. */
export const HistoryScope = z.enum(['all', 'main']);
export type HistoryScope = z.infer<typeof HistoryScope>;

export const HISTORY_QUERY_MAX = 500;
export const HISTORY_SEARCH_LIMIT_MAX = 100;
export const HISTORY_SIMILAR_LIMIT_MAX = 50;
export const HISTORY_CHUNKS_PAGE = 40;
export const HISTORY_CHUNKS_PAGE_MAX = 100;
export const HISTORY_CONVERSATIONS_PAGE = 50;

const limit = (def: number, max: number) => z.coerce.number().int().min(1).max(max).default(def);

/** Filters both searches take. `account` is an account name on the machine asked. */
const HistoryFilters = z.object({
  project: HistoryProjectKey.optional(),
  account: AccountName.optional(),
  scope: HistoryScope.default('all'),
});

/**
 * GET /api/history/search. Chunks with every word (else any word, with a `note`), at most 3 per
 * conversation. `since` and `until` are dates of the chunk, `until` inclusive. A query with
 * `"`, `*`, `^`, AND, OR, NOT or NEAR is taken as FTS5 syntax; a malformed one is 400.
 */
export const HistorySearchQuery = HistoryFilters.extend({
  q: z.string().trim().min(1).max(HISTORY_QUERY_MAX),
  mode: HistorySearchMode.default('fts'),
  since: HistoryDay.optional(),
  until: HistoryDay.optional(),
  limit: limit(30, HISTORY_SEARCH_LIMIT_MAX),
});
export type HistorySearchQuery = z.infer<typeof HistorySearchQuery>;
/** What a client passes; defaults fill the rest. */
export type HistorySearchParams = Omit<z.input<typeof HistorySearchQuery>, 'limit'> & {
  limit?: number;
};

/**
 * GET /api/history/similar: the chunks nearest in meaning to `ref`, the best one of each other
 * conversation. Needs the model's stored vectors but no model; 503 while the helper can't answer.
 */
export const HistorySimilarQuery = HistoryFilters.extend({
  ref: HistoryChunkRef,
  limit: limit(10, HISTORY_SIMILAR_LIMIT_MAX),
});
export type HistorySimilarQuery = z.infer<typeof HistorySimilarQuery>;
export type HistorySimilarParams = Omit<z.input<typeof HistorySimilarQuery>, 'limit'> & {
  limit?: number;
};

/** A position in the newest-first conversation list; from `next` of the page before. */
export const HistoryCursor = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT[0-9:.]{2,20}(?:Z|[+-]\d\d:\d\d)?$/, {
    error: 'Must be a cursor from an earlier page',
  });

/** GET /api/history/conversations: main conversations, newest activity first. */
export const HistoryConversationsQuery = z.object({
  project: HistoryProjectKey.optional(),
  account: AccountName.optional(),
  before: HistoryCursor.optional(),
  limit: limit(HISTORY_CONVERSATIONS_PAGE, 100),
});
export type HistoryConversationsQuery = z.infer<typeof HistoryConversationsQuery>;
export type HistoryConversationsParams = Omit<
  z.input<typeof HistoryConversationsQuery>,
  'limit'
> & { limit?: number };

/** GET /api/history/conversations/:id/chunks: chunks from seq `from` on. */
export const HistoryChunksQuery = z.object({
  from: z.coerce.number().int().min(0).max(1e9).default(0),
  limit: limit(HISTORY_CHUNKS_PAGE, HISTORY_CHUNKS_PAGE_MAX),
});
export type HistoryChunksQuery = z.infer<typeof HistoryChunksQuery>;
export interface HistoryChunksParams {
  from?: number;
  limit?: number;
}

export const HistoryProject = z.object({
  key: HistoryProjectKey,
  /** Relative to a configured root (`MODELBOARD_HISTORY_ROOTS`), else the key. */
  name: z.string(),
  /** The folder's own name. */
  folder: z.string(),
});
export type HistoryProject = z.infer<typeof HistoryProject>;

/**
 * Text with the matched words marked. Each range is `[start, end)` in UTF-16 code units of
 * `text`, in order and not overlapping. `…` in the text marks where it was cut.
 */
export const HighlightedText = z.object({
  text: z.string(),
  highlights: z.array(z.tuple([z.number().int(), z.number().int()])),
});
export type HighlightedText = z.infer<typeof HighlightedText>;

export const HistoryHit = z.object({
  ref: HistoryChunkRef,
  seq: z.number().int(),
  ts: Timestamp.nullable(),
  /** The subagent whose transcript the chunk is from; null in the main conversation. */
  agent: z.object({ id: z.string(), type: z.string().nullable() }).nullable(),
  snippet: HighlightedText,
  /** Higher is better; comparable only within one response. */
  score: z.number(),
});
export type HistoryHit = z.infer<typeof HistoryHit>;

/** A conversation's hits, in the order of its best hit among all conversations. */
export const HistoryHitGroup = z.object({
  /** The main conversation's session id. */
  id: z.string(),
  title: z.string(),
  project: HistoryProject.nullable(),
  /** The worktree it ran in, as a project key; null when it ran in the project folder. */
  worktree: z.string().nullable(),
  /** The account of its last session-owner record, by name here; null when unknown. */
  account: z.string().nullable(),
  start: Timestamp.nullable(),
  hits: z.array(HistoryHit),
});
export type HistoryHitGroup = z.infer<typeof HistoryHitGroup>;

export const HistorySearchResponse = z.object({
  query: z.string(),
  /** The ranking that ran: fts when vec or hybrid fell back. */
  mode: HistorySearchMode,
  /** Why the results differ from what was asked (a fallback, any-word matches); for display. */
  note: z.string().nullable(),
  /** When the index last finished an update. */
  indexedAt: Timestamp.nullable(),
  conversations: z.array(HistoryHitGroup),
});
export type HistorySearchResponse = z.infer<typeof HistorySearchResponse>;

export const HistorySimilarResponse = z.object({
  ref: HistoryChunkRef,
  indexedAt: Timestamp.nullable(),
  conversations: z.array(HistoryHitGroup),
});
export type HistorySimilarResponse = z.infer<typeof HistorySimilarResponse>;

/** Token counts; `tokens` sums them all. */
export const HistoryUsage = z.object({
  calls: z.number(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite5m: z.number(),
  cacheWrite1h: z.number(),
  tokens: z.number(),
});
export type HistoryUsage = z.infer<typeof HistoryUsage>;

export const HistoryPullRequest = z.object({
  n: z.number(),
  url: z.string(),
  repo: z.string().nullable(),
});
export type HistoryPullRequest = z.infer<typeof HistoryPullRequest>;

/** A conversation as a list shows it. */
export const HistoryConversationSummary = z.object({
  /** Session id; a subagent's agent id in a subagent's header. */
  id: z.string(),
  title: z.string(),
  project: HistoryProject.nullable(),
  worktree: z.string().nullable(),
  start: Timestamp.nullable(),
  end: Timestamp.nullable(),
  durationMs: z.number(),
  /** Messages the owner sent. */
  turns: z.number(),
  /** Accounts that ran it, by name here; `unknown` for an account this machine doesn't have. */
  accounts: z.array(z.string()),
  model: z.string().nullable(),
  branch: z.string().nullable(),
  prs: z.array(HistoryPullRequest),
  /** Its own and its subagents' tokens. */
  tokens: z.number(),
  subagentTokens: z.number(),
  usage: HistoryUsage,
  /** The transcript file is gone from disk; the index keeps its text. */
  missing: z.boolean(),
});
export type HistoryConversationSummary = z.infer<typeof HistoryConversationSummary>;

export const HistoryConversationsResponse = z.object({
  indexedAt: Timestamp.nullable(),
  conversations: z.array(HistoryConversationSummary),
  /** `before` for the next page; null on the last. */
  next: z.string().nullable(),
});
export type HistoryConversationsResponse = z.infer<typeof HistoryConversationsResponse>;

/** An earlier or later conversation of a chain (continued, forked or compacted). */
export const HistoryConversationLink = z.object({
  id: z.string(),
  /** How it was derived, as the transcript records it. */
  via: z.string().nullable(),
  title: z.string().nullable(),
  start: Timestamp.nullable(),
  /** Whether the index has it (only then can it be opened). */
  indexed: z.boolean(),
});
export type HistoryConversationLink = z.infer<typeof HistoryConversationLink>;

export const HistorySubagent = z.object({
  id: z.string(),
  type: z.string().nullable(),
  description: z.string(),
  model: z.string().nullable(),
  start: Timestamp.nullable(),
  end: Timestamp.nullable(),
  tokens: z.number(),
});
export type HistorySubagent = z.infer<typeof HistorySubagent>;

/** GET /api/history/conversations/:id: a conversation's header. */
export const HistoryConversation = HistoryConversationSummary.extend({
  /** For a subagent: its main conversation's session id. */
  parent: z.string().nullable(),
  /** For a subagent: its type, e.g. `Explore`. */
  agentType: z.string().nullable(),
  /** Its own usage (subagents left out) per model; '' for calls without a model. */
  byModel: z.record(z.string(), HistoryUsage),
  compactions: z.array(z.object({ ts: Timestamp.nullable(), preTokens: z.number().nullable() })),
  /** How many chunks the reader can page through. */
  chunks: z.number(),
  /** Per API call: [epoch ms, tokens the model read (input and cache)]. */
  context: z.array(z.tuple([z.number(), z.number()])),
  earlier: z.array(HistoryConversationLink),
  later: z.array(HistoryConversationLink),
  subagents: z.array(HistorySubagent),
});
export type HistoryConversation = z.infer<typeof HistoryConversation>;

export const HistoryConversationResponse = z.object({
  indexedAt: Timestamp.nullable(),
  conversation: HistoryConversation,
});
export type HistoryConversationResponse = z.infer<typeof HistoryConversationResponse>;

/** Who wrote a message. null: the chunk starts inside a message of the chunk before. */
export const HistoryRole = z.enum(['owner', 'claude', 'brief', 'agent']);
export type HistoryRole = z.infer<typeof HistoryRole>;

export const HistoryMessage = z.object({
  role: HistoryRole.nullable(),
  /** Continues a message cut at the chunk before. */
  cont: z.boolean(),
  text: z.string(),
});
export type HistoryMessage = z.infer<typeof HistoryMessage>;

export const HistoryChunk = z.object({
  seq: z.number().int(),
  ts: Timestamp.nullable(),
  /** The conversation's last chunk, still growing. */
  open: z.boolean(),
  messages: z.array(HistoryMessage),
  /** Tool calls made from this chunk until the next one: tool name → count. */
  tools: z.record(z.string(), z.number()),
});
export type HistoryChunk = z.infer<typeof HistoryChunk>;

export const HistoryChunksResponse = z.object({
  id: z.string(),
  total: z.number().int(),
  from: z.number().int(),
  /** `from` for the next page; null on the last. */
  next: z.number().int().nullable(),
  chunks: z.array(HistoryChunk),
});
export type HistoryChunksResponse = z.infer<typeof HistoryChunksResponse>;

/** GET /api/history/projects: projects with conversations, most recently active first. */
export const HistoryProjectsResponse = z.object({
  indexedAt: Timestamp.nullable(),
  projects: z.array(
    HistoryProject.extend({
      lastActivity: Timestamp.nullable(),
      /** Main conversations. */
      conversations: z.number(),
    }),
  ),
});
export type HistoryProjectsResponse = z.infer<typeof HistoryProjectsResponse>;

/** GET /api/history/accounts: the account names the `account` filters take on this machine. */
export const HistoryAccountsResponse = z.object({
  accounts: z.array(z.object({ name: AccountName })),
});
export type HistoryAccountsResponse = z.infer<typeof HistoryAccountsResponse>;

/**
 * GET /api/history/usage: tokens and API-equivalent dollars from the index's per-day usage.
 * `since` and `until` are local days of the machine asked, both inclusive; either may be left
 * out. `account` counts the calls each account made.
 */
export const HistoryUsageQuery = z
  .object({
    project: HistoryProjectKey.optional(),
    account: AccountName.optional(),
    since: HistoryDay.optional(),
    until: HistoryDay.optional(),
  })
  .refine((q) => q.since === undefined || q.until === undefined || q.since <= q.until, {
    error: 'since must not be after until',
  });
export type HistoryUsageQuery = z.infer<typeof HistoryUsageQuery>;
export type HistoryUsageParams = z.input<typeof HistoryUsageQuery>;

/**
 * Usage with its price: `cost` is US dollars at the API's list prices (what the same tokens
 * would cost there; subscriptions are not billed this way). Tokens of a model with no listed
 * price count in `unpricedTokens` and add nothing to `cost`.
 */
export const HistoryUsageCost = HistoryUsage.extend({
  cost: z.number(),
  unpricedTokens: z.number(),
});
export type HistoryUsageCost = z.infer<typeof HistoryUsageCost>;

/** Dollars by token kind; cache writes of both lifetimes together. */
export const HistoryCostByKind = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
});
export type HistoryCostByKind = z.infer<typeof HistoryCostByKind>;

export const HistoryUsageDay = z.object({
  day: HistoryDay,
  usage: HistoryUsageCost,
  costByKind: HistoryCostByKind,
  /** By model family (opus, sonnet, haiku…, else the model id). */
  families: z.record(z.string(), z.object({ tokens: z.number(), cost: z.number() })),
});
export type HistoryUsageDay = z.infer<typeof HistoryUsageDay>;

/** The tokens of one hour's calls, every machine and device agreeing on which hour that is. */
export const HistoryUsageHour = z.object({
  /** Its start, a UTC instant. */
  hour: Timestamp,
  /** Tokens, not dollars, by kind. */
  tokens: HistoryCostByKind,
  /** Tokens by model family, as in a day. */
  families: z.record(z.string(), z.number()),
});
export type HistoryUsageHour = z.infer<typeof HistoryUsageHour>;

const ModelUsage = z.object({ model: z.string(), usage: HistoryUsageCost });

export const HistoryUsageResponse = z.object({
  indexedAt: Timestamp.nullable(),
  /** The date of the price table. */
  pricesAsOf: HistoryDay,
  totals: HistoryUsageCost,
  /** The part subagents used. */
  subagents: HistoryUsageCost,
  /** Days with calls, oldest first. */
  days: z.array(HistoryUsageDay),
  /**
   * Hours with calls around the range's last day (3 days before to 1 after), oldest first;
   * none from a machine on a release without them.
   */
  hours: z.array(HistoryUsageHour).default([]),
  /** Most tokens first, in every list. `unknown` for a model or type not recorded. */
  models: z.array(ModelUsage),
  /** By account name here; `unknown` for one this machine doesn't have. */
  accounts: z.array(z.object({ name: z.string(), usage: HistoryUsageCost })),
  /** By project of the main conversation; null when its folder is not recorded. */
  projects: z.array(z.object({ project: HistoryProject.nullable(), usage: HistoryUsageCost })),
  /** Subagents by type, each with its models. */
  agentTypes: z.array(
    z.object({ type: z.string(), usage: HistoryUsageCost, models: z.array(ModelUsage) }),
  ),
  /** The costliest conversations (their subagents included), most dollars first. */
  conversations: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      project: HistoryProject.nullable(),
      start: Timestamp.nullable(),
      end: Timestamp.nullable(),
      turns: z.number(),
      usage: HistoryUsageCost,
    }),
  ),
});
export type HistoryUsageResponse = z.infer<typeof HistoryUsageResponse>;

/** `path?k=v&…` for the defined values. */
export const withQuery = <Q extends { [K in keyof Q]?: string | number | undefined }>(
  path: string,
  query: Q,
): string => {
  const params = new URLSearchParams();
  for (const key of Object.keys(query) as (keyof Q & string)[]) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? path : `${path}?${text}`;
};
