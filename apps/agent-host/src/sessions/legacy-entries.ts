import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { MARK_KINDS, NotFoundError } from '@modelboard/core';
import type { AgentMark, MarkKind, Repositories, TransactionRunner } from '@modelboard/core';
import { UserMessageEntry } from '@modelboard/shared';
import type { AgentEntry, AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { readTranscriptRetention } from '../runtime/claude-settings.ts';
import { SessionFileIndex } from '../runtime/session-file.ts';
import type { FileUserLine } from '../runtime/session-file.ts';
import { promptText, userPrompt } from './attachments.ts';
import type { TranscriptService } from './transcript-service.ts';

/** How messages sent together were joined into one prompt before they became text blocks. */
const BATCH_SEPARATOR = '\n\n';

/** A user message mark matched to the session-file line that carries it. */
export interface UserMarkMatch {
  id: EntryId;
  claudeUuid: string;
  blockIndex: number;
}

/** How long after a message's mark its prompt line may be written and still be its line. */
const MATCH_WINDOW_MS = 10 * 60 * 1000;

/** Claude Code keeps session files at least this many days, or the prune leaves content rows be. */
const MIN_RETENTION_DAYS = 90;

const markText = (mark: AgentMark): string | null =>
  typeof mark.data['text'] === 'string' ? mark.data['text'] : null;

/** What the model received for the message: its text with attachments and pickup context. */
const sentText = (mark: AgentMark): string | null => {
  const text = markText(mark);
  if (text === null) return null;
  const parsed = UserMessageEntry.pick({ attachments: true, pickup: true }).safeParse(mark.data);
  return parsed.success
    ? promptText(userPrompt(text, parsed.data.attachments, parsed.data.pickup))
    : text;
};

/**
 * Matches user message marks that predate session-file references to the file's prompt lines,
 * by the text the model received and in order: a line holds one message, or several sent together and joined by a
 * blank line, which number their blocks 0..n-1. A line matches a mark only if it was written
 * after the mark and within ten minutes of it. Lines and marks already matched stay so; a line
 * that matches no mark, such as one from a session the marks skip, is passed over.
 */
export const matchUserMarks = (
  marks: readonly AgentMark[],
  lines: readonly FileUserLine[],
): UserMarkMatch[] => {
  const users = marks.filter((m) => m.kind === 'user_message');
  const claimedUpTo = new Map<string, number>();
  users.forEach((mark, i) => {
    if (mark.claudeUuid !== null) claimedUpTo.set(mark.claudeUuid, i);
  });
  const matches: UserMarkMatch[] = [];
  let next = 0;
  for (const line of lines) {
    const claimed = claimedUpTo.get(line.uuid);
    if (claimed !== undefined) {
      next = Math.max(next, claimed + 1);
      continue;
    }
    const lineText = line.blocks.join(BATCH_SEPARATOR);
    const lineAt = Date.parse(line.createdAt);
    const open = (mark: AgentMark | undefined): mark is AgentMark => {
      if (mark?.claudeUuid !== null || markText(mark) === null) return false;
      const age = lineAt - Date.parse(mark.createdAt);
      return age >= 0 && age <= MATCH_WINDOW_MS;
    };
    const run = findRun(users, next, lineText.trim(), open);
    if (!run) continue;
    const [start, end] = run;
    for (let i = start; i <= end; i++) {
      const mark = users[i];
      if (!mark) continue;
      matches.push({ id: mark.id, claudeUuid: line.uuid, blockIndex: i - start });
    }
    next = end + 1;
  }
  return matches;
};

/** The first run of open marks from `from` whose texts, joined, equal `target` (trimmed). */
const findRun = (
  users: readonly AgentMark[],
  from: number,
  target: string,
  open: (mark: AgentMark | undefined) => mark is AgentMark,
): [number, number] | null => {
  for (let start = from; start < users.length; start++) {
    let joined = '';
    for (let end = start; end < users.length; end++) {
      const mark = users[end];
      if (!open(mark)) break;
      const text = sentText(mark) ?? '';
      joined = end === start ? text : joined + BATCH_SEPARATOR + text;
      const trimmed = joined.trim();
      if (trimmed === target) return [start, end];
      if (!target.startsWith(joined.trimStart())) break;
    }
  }
  return null;
};

export interface LegacyPruneDeps {
  repos: Pick<Repositories, 'marks' | 'sessions' | 'legacyEntries'>;
  /** Moves a metadata row to a mark and deletes the row in one transaction. */
  tx: TransactionRunner;
  transcripts: Pick<TranscriptService, 'sessionFiles'>;
  logger: Pick<Logger, 'info' | 'warn'>;
  /** How many days Claude Code keeps session files in each config dir; reads the settings. */
  retention?: typeof readTranscriptRetention;
}

/** Retention per config dir, read once per prune run, and the dirs already logged as too short. */
interface RetentionCache {
  days: Map<string, Promise<number>>;
  warned: Set<string>;
}

const newRetentionCache = (): RetentionCache => ({ days: new Map(), warned: new Set() });

/** The config dir a session file is in: `<dir>/projects/<slug>/<session>.jsonl`. */
const configDirOf = (path: string): string => dirname(dirname(dirname(path)));

/** The session files whose config dir keeps files long enough to delete what they hold. */
const durableFiles = async (
  deps: LegacyPruneDeps,
  cache: RetentionCache,
  files: readonly SessionFileIndex[],
): Promise<SessionFileIndex[]> => {
  const read = deps.retention ?? readTranscriptRetention;
  const fresh = [...new Set(files.map((f) => configDirOf(f.path)))].filter(
    (dir) => !cache.days.has(dir),
  );
  if (fresh.length > 0) {
    const pending = read(fresh.map((dir) => ({ account: null, dir })));
    fresh.forEach((dir, i) => {
      cache.days.set(
        dir,
        pending.then((all) => all[i]?.days ?? 0),
      );
    });
  }
  const kept: SessionFileIndex[] = [];
  for (const file of files) {
    const dir = configDirOf(file.path);
    const days = (await cache.days.get(dir)) ?? 0;
    if (days >= MIN_RETENTION_DAYS) kept.push(file);
    else if (!cache.warned.has(dir)) {
      cache.warned.add(dir);
      deps.logger.warn(
        { dir, days },
        'claude keeps session files under 90 days here: archived rows stay',
      );
    }
  }
  return kept;
};

/** Indexes of the subagent files that sit beside a session file. */
const subagentFiles = async (
  file: SessionFileIndex,
  logger: LegacyPruneDeps['logger'],
): Promise<SessionFileIndex[]> => {
  const dir = join(dirname(file.path), basename(file.path, '.jsonl'), 'subagents');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  return Promise.all(
    names
      .filter((n) => n.startsWith('agent-') && n.endsWith('.jsonl'))
      .map(async (n) => {
        const index = new SessionFileIndex(join(dir, n), logger);
        await index.update();
        return index;
      }),
  );
};

export interface LegacyPruneResult {
  agents: number;
  /** Content rows removed because a session file holds them, or because a subagent made them. */
  deleted: number;
  /** Rows found in no file, kept as the archive. */
  kept: number;
  /** User messages matched to their session-file line. */
  matched: number;
  /** Metadata rows written by an earlier release's worker, moved to marks. */
  moved: number;
}

/**
 * Removes the chat content rows stored before transcripts were read from session files, for
 * each agent that still has some: rows a session file holds and all subagent rows go, the rest
 * stay as the agent's archive. Metadata rows (workers of an earlier release keep writing them
 * after the migration) become marks first, and user messages are tied to their file lines. Safe
 * to run again; a second run changes nothing.
 */
export const pruneLegacyEntries = async (
  deps: LegacyPruneDeps,
  /** Agents to leave to another host: those of a runner-mode machine. */
  skip?: (agentId: AgentId) => Promise<boolean>,
): Promise<LegacyPruneResult> => {
  const { repos, logger } = deps;
  const result: LegacyPruneResult = { agents: 0, deleted: 0, kept: 0, matched: 0, moved: 0 };
  const cache = newRetentionCache();
  for (const agentId of await repos.legacyEntries.agentIdsWithEntries()) {
    try {
      if (await skip?.(agentId)) continue;
      const one = await pruneLegacyAgent(deps, agentId, cache);
      if (!one) continue;
      result.agents++;
      result.deleted += one.deleted;
      result.kept += one.kept;
      result.matched += one.matched;
      result.moved += one.moved;
    } catch (err) {
      if (err instanceof NotFoundError) continue;
      logger.warn({ err, agentId }, 'pruning archived transcript rows failed');
    }
  }
  return result;
};

const isMarkKind = (kind: string): kind is MarkKind =>
  (MARK_KINDS as readonly string[]).includes(kind);

const ROW_COLUMNS = new Set(['id', 'agentId', 'seq', 'kind', 'createdAt']);

/** An entry's stored fields: everything the row's own columns do not carry. */
const entryData = (row: AgentEntry): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !ROW_COLUMNS.has(key)));

/**
 * The metadata rows among `rows` (one agent's, in order) in the shape of marks, anchored as
 * migration 0006 did: after the nearest earlier content row that is not a subagent's.
 */
export const metadataMarks = (
  rows: readonly AgentEntry[],
  sessionOrdinal: number | null,
): AgentMark[] => {
  const marks: AgentMark[] = [];
  let anchor: EntryId | null = null;
  for (const row of rows) {
    const { id, agentId, seq, kind, createdAt } = row;
    if (!isMarkKind(kind)) {
      if (!('parentToolUseId' in row) || row.parentToolUseId === null) anchor = id;
      continue;
    }
    marks.push({
      id,
      agentId,
      seq,
      kind,
      sessionOrdinal,
      afterEntryId: anchor,
      claudeUuid: null,
      blockIndex: null,
      data: entryData(row),
      createdAt,
    });
  }
  return marks;
};

/** Moves metadata rows into marks. Returns the rows it moved. */
const moveMetadata = async (
  { repos, tx }: LegacyPruneDeps,
  agentId: AgentId,
  rows: readonly AgentEntry[],
): Promise<AgentEntry[]> => {
  const metadata = rows.filter((row) => isMarkKind(row.kind));
  if (metadata.length === 0) return [];
  const ordinals = (await repos.sessions.listByAgent(agentId)).map((s) => s.ordinal);
  const sessionOrdinal = ordinals.length > 0 ? Math.max(...ordinals) : null;
  for (const mark of metadataMarks(rows, sessionOrdinal)) {
    // An old worker rewrites a row it wrote before (a decided permission request), so a mark
    // that exists takes the newer fields, except a user message, which the prune has reconciled.
    await tx.run(async (t) => {
      const existing = await t.marks.findById(mark.id);
      if (!existing) {
        // The repository numbers marks itself, not by the row's seq.
        await t.marks.insert({
          id: mark.id,
          agentId,
          kind: mark.kind,
          sessionOrdinal,
          afterEntryId: mark.afterEntryId,
          claudeUuid: null,
          blockIndex: null,
          data: mark.data,
          createdAt: mark.createdAt,
        });
      } else if (mark.kind !== 'user_message') {
        await t.marks.update(mark.id, { data: mark.data });
      }
      await t.legacyEntries.deleteByIds([mark.id]);
    });
  }
  return metadata;
};

/**
 * Prunes one agent's legacy rows (see `pruneLegacyEntries`); null when it has none, which costs
 * one query.
 */
export const pruneLegacyAgent = async (
  deps: LegacyPruneDeps,
  agentId: AgentId,
  cache: RetentionCache = newRetentionCache(),
): Promise<Omit<LegacyPruneResult, 'agents'> | null> => {
  const { repos, transcripts } = deps;
  const all = await repos.legacyEntries.listByAgent(agentId);
  if (all.length === 0) return null;
  const moved = await moveMetadata(deps, agentId, all);
  const movedIds = new Set(moved.map((row) => row.id));
  const rows = all.filter((row) => !movedIds.has(row.id));
  const [files, marks] = await Promise.all([
    transcripts.sessionFiles(agentId),
    repos.marks.listByAgent(agentId),
  ]);
  const indexes = files.flatMap((f) => (f.file ? [f.file] : []));
  // Lines are scanned only when a message mark still lacks its line.
  const unmatched = marks.some(
    (m) => m.kind === 'user_message' && m.claudeUuid === null && markText(m) !== null,
  );
  const matches = unmatched
    ? matchUserMarks(
        marks,
        indexes.flatMap((index) => [...index.userLines()]),
      )
    : [];
  for (const m of matches) await repos.marks.setClaudeRef(m.id, m.claudeUuid, m.blockIndex);
  const durable = await durableFiles(deps, cache, indexes);
  const subagents = rows.some((row) => row.kind === 'tool_call' && row.parentToolUseId !== null)
    ? (await Promise.all(durable.map((f) => subagentFiles(f, deps.logger)))).flat()
    : [];
  const gone = rows.filter((row) =>
    row.kind === 'tool_call' && row.parentToolUseId !== null
      ? subagents.some((index) => index.entry(row.id) !== undefined)
      : durable.some((index) => index.entry(row.id) !== undefined),
  );
  await repos.legacyEntries.deleteByIds(gone.map((row) => row.id));
  return {
    deleted: gone.length,
    kept: rows.length - gone.length,
    matched: matches.length,
    moved: moved.length,
  };
};
