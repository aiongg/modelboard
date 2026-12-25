import {
  HISTORY_QUERY_MAX,
  type HighlightedText,
  type HistoryChunk,
  type HistoryConversation,
  type HistoryConversationSummary,
  type HistoryHitGroup,
  type HistoryRole,
  type HistorySearchMode,
  type HistorySearchParams,
  type MachineId,
} from '@modelboard/shared';

/** What the search screen asks, as the user set it. Saved across reloads. */
export interface HistorySearchInput {
  readonly query: string;
  readonly mode: HistorySearchMode;
  /** A project key; '' for every project. */
  readonly project: string;
  /** An account name; '' for every account. */
  readonly account: string;
  /** YYYY-MM-DD or ''. */
  readonly since: string;
  readonly until: string;
  /** Main conversations only, without their subagents. */
  readonly mainOnly: boolean;
}

export const EMPTY_HISTORY_SEARCH: HistorySearchInput = {
  query: '',
  mode: 'fts',
  project: '',
  account: '',
  since: '',
  until: '',
  mainOnly: false,
};

const DAY = /^\d{4}-\d\d-\d\d$/;

/** The request for `input`; null when there is nothing to search for. */
export const historySearchParams = (input: HistorySearchInput): HistorySearchParams | null => {
  const q = input.query.trim().slice(0, HISTORY_QUERY_MAX);
  if (q === '') return null;
  return {
    q,
    mode: input.mode,
    scope: input.mainOnly ? 'main' : 'all',
    project: input.project === '' ? undefined : input.project,
    account: input.account === '' ? undefined : input.account,
    since: DAY.test(input.since) ? input.since : undefined,
    until: DAY.test(input.until) ? input.until : undefined,
  };
};

/** How many filters narrow the search, for the filter button's count. */
export const historyFilterCount = (input: HistorySearchInput): number =>
  [input.project, input.account, input.since, input.until].filter((v) => v !== '').length +
  (input.mainOnly ? 1 : 0);

/** A machine's search answer; `machine` null is this instance. */
export interface MachineHits {
  readonly machine: MachineId | null;
  readonly conversations: readonly HistoryHitGroup[];
}

export interface MergedHitGroup extends HistoryHitGroup {
  readonly machine: MachineId | null;
  /** Unique across machines. */
  readonly key: string;
}

const bestScore = (group: HistoryHitGroup): number =>
  group.hits.reduce((best, hit) => Math.max(best, hit.score), Number.NEGATIVE_INFINITY);

/**
 * One list from several machines' answers. Scores compare only within one answer, so each
 * group's best score is scaled to where it falls between its answer's worst (0) and best (1);
 * equal scaled scores keep each answer's own order, then the order of `answers`.
 */
export const mergeHitGroups = (answers: readonly MachineHits[]): MergedHitGroup[] => {
  const ranked = answers.flatMap(({ machine, conversations }, answer) => {
    const scores = conversations.map(bestScore);
    const top = Math.max(...scores);
    const bottom = Math.min(...scores);
    const span = top - bottom;
    return conversations.map((group, rank) => ({
      group: { ...group, machine, key: `${machine ?? ''}/${group.id}` },
      scaled: span > 0 && Number.isFinite(span) ? ((scores[rank] ?? bottom) - bottom) / span : 1,
      rank,
      answer,
    }));
  });
  ranked.sort((a, b) => b.scaled - a.scaled || a.rank - b.rank || a.answer - b.answer);
  return ranked.map((r) => r.group);
};

export interface MachineConversations {
  readonly machine: MachineId | null;
  readonly conversations: readonly HistoryConversationSummary[];
}

export interface MergedConversation extends HistoryConversationSummary {
  readonly machine: MachineId | null;
  readonly key: string;
}

const lastActive = (c: HistoryConversationSummary): number =>
  Date.parse(c.end ?? c.start ?? '') || 0;

/** Conversations of several machines, newest activity first. */
export const mergeConversations = (
  answers: readonly MachineConversations[],
): MergedConversation[] =>
  answers
    .flatMap(({ machine, conversations }) =>
      conversations.map((c) => ({ ...c, machine, key: `${machine ?? ''}/${c.id}` })),
    )
    .sort((a, b) => lastActive(b) - lastActive(a));

/** Projects of several machines, each key once, in the order first seen. */
export const mergeProjects = (
  lists: readonly (readonly { key: string; name: string }[])[],
): { key: string; name: string }[] => {
  const byKey = new Map<string, string>();
  for (const list of lists) for (const p of list) if (!byKey.has(p.key)) byKey.set(p.key, p.name);
  return [...byKey].map(([key, name]) => ({ key, name }));
};

/** Account names of several machines, each once, sorted. */
export const mergeAccounts = (lists: readonly (readonly string[])[]): string[] =>
  [...new Set(lists.flat())].sort();

export interface TextRun {
  readonly text: string;
  readonly hit: boolean;
}

/** `snippet` split at its highlights. Ranges out of order, overlapping or out of bounds are dropped. */
export const highlightedRuns = ({ text, highlights }: HighlightedText): TextRun[] => {
  const runs: TextRun[] = [];
  let at = 0;
  for (const [start, end] of highlights) {
    if (start < at || end <= start || end > text.length) continue;
    if (start > at) runs.push({ text: text.slice(at, start), hit: false });
    runs.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) runs.push({ text: text.slice(at), hit: false });
  return runs;
};

/** A chunk's reference, as `similar` takes it. */
export const chunkRef = (conversationId: string, seq: number): string =>
  `${conversationId}:${String(seq)}`;

/** The conversation (or subagent) and seq a chunk reference names. */
export const parseChunkRef = (ref: string): { id: string; seq: number } | null => {
  const colon = ref.lastIndexOf(':');
  const seq = Number(ref.slice(colon + 1));
  return colon > 0 && Number.isInteger(seq) && seq >= 0 ? { id: ref.slice(0, colon), seq } : null;
};

/** Chunks shown before an opened hit, for context. */
export const CHUNKS_BEFORE_HIT = 2;

/** Where the reader starts loading for a hit at `at`; 0 without one. */
export const firstChunkFor = (at: number | null): number =>
  at === null ? 0 : Math.max(0, at - CHUNKS_BEFORE_HIT);

export const ROLE_LABELS: Readonly<Record<HistoryRole, string>> = {
  owner: 'You',
  claude: 'Claude',
  brief: 'Brief',
  agent: 'Agent',
};

/** Who wrote a message as a reader shows it: a cut message continues the role before it. */
export const messageRoles = (
  chunks: readonly Pick<HistoryChunk, 'messages'>[],
): (HistoryRole | null)[][] => {
  let last: HistoryRole | null = null;
  return chunks.map((chunk) =>
    chunk.messages.map((message) => {
      last = message.role ?? last;
      return last;
    }),
  );
};

/** `~/…` expanded with `homeDir`; other paths as they are; null without a home folder. */
export const historyProjectFolder = (key: string, homeDir: string): string | null => {
  if (key === '~') return homeDir === '' ? null : homeDir;
  if (key.startsWith('~/'))
    return homeDir === '' ? null : `${homeDir.replace(/\/$/, '')}${key.slice(1)}`;
  return key;
};

/** The selected chunks: both ends included, in order. */
export interface ChunkRange {
  readonly from: number;
  readonly to: number;
}

/** Selecting chunk `seq` starts a range, or stretches the one there is to reach it. */
export const extendRange = (range: ChunkRange | null, seq: number): ChunkRange =>
  range === null
    ? { from: seq, to: seq }
    : { from: Math.min(range.from, seq), to: Math.max(range.to, seq) };

const stamp = (ts: string | null): string =>
  ts === null ? '' : ` (${ts.slice(0, 16).replace('T', ' ')})`;

/**
 * A conversation's text as a Markdown file an agent can read: a header, then each message under
 * its role. Messages cut at a chunk boundary are joined again.
 */
export const conversationMarkdown = (
  conversation: Pick<HistoryConversation, 'id' | 'title' | 'project' | 'start' | 'end'>,
  chunks: readonly HistoryChunk[],
  range: ChunkRange | null,
): string => {
  const lines = [`# ${conversation.title}`, ''];
  lines.push(`Earlier Claude Code conversation \`${conversation.id}\``);
  if (conversation.project) lines.push(`in \`${conversation.project.key}\``);
  if (conversation.start) lines.push(`from ${conversation.start} to ${conversation.end ?? '?'}`);
  if (range) lines.push(`(chunks ${String(range.from)} to ${String(range.to)} of it)`);
  lines.push('');
  const shown = range ? chunks.filter((c) => c.seq >= range.from && c.seq <= range.to) : chunks;
  const roles = messageRoles(shown);
  shown.forEach((chunk, c) => {
    chunk.messages.forEach((message, m) => {
      if (message.cont && (c > 0 || m > 0)) {
        lines.push(message.text, '');
        return;
      }
      const role = roles[c]?.[m] ?? null;
      const heading = role === null ? 'Continued' : ROLE_LABELS[role];
      lines.push(`## ${heading}${m === 0 ? stamp(chunk.ts) : ''}`, '', message.text, '');
    });
  });
  return lines.join('\n');
};

/** A file name for the conversation's text. */
export const conversationFileName = (title: string, range: ChunkRange | null): string => {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'conversation';
  return range ? `${slug}-${String(range.from)}-${String(range.to)}.md` : `${slug}.md`;
};

/**
 * Formatters by their options, made once: `toLocale…String` builds a new one on every call, which
 * costs about a millisecond on a phone and runs for every message of a long chat.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatWith = (date: Date, options: Intl.DateTimeFormatOptions): string => {
  const key = JSON.stringify(options);
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(undefined, options);
    formatters.set(key, format);
  }
  return format.format(date);
};

/** A short date: time today, day and month this year, else the full date. */
export const formatHistoryDate = (ts: string | null, now: Date = new Date()): string => {
  if (ts === null) return '';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === now.toDateString()) {
    return formatWith(date, { hour: '2-digit', minute: '2-digit' });
  }
  return formatWith(
    date,
    date.getFullYear() === now.getFullYear()
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' },
  );
};

/** Day and time, for lists with several entries a day. */
export const formatDayTime = (ts: string): string =>
  formatWith(new Date(ts), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** An entry's time: the time of day today, else the date. Empty for an unreadable time. */
export const entryTime = (at: string, now: Date = new Date()): string => {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return date.toDateString() === now.toDateString()
    ? formatWith(date, { hour: 'numeric', minute: '2-digit' })
    : formatHistoryDate(at, now);
};

/** Token counts as 12k or 1.2M. */
export const formatTokens = (tokens: number): string => {
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(1)}M`;
  if (tokens >= 1e3) return `${String(Math.round(tokens / 1e3))}k`;
  return String(tokens);
};
