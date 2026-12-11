import { NotFoundError } from '@modelboard/core';
import type { AgentMark, Repositories } from '@modelboard/core';
import type { AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { FileUserLine } from '../runtime/session-file.ts';
import type { TranscriptService } from './transcript-service.ts';

/** How messages sent together were joined into one prompt before they became text blocks. */
const BATCH_SEPARATOR = '\n\n';

/** A user message mark matched to the session-file line that carries it. */
export interface UserMarkMatch {
  id: EntryId;
  claudeUuid: string;
  blockIndex: number;
  /** The line holds exactly this message's text, so the mark need not keep it. */
  clearText: boolean;
}

const markText = (mark: AgentMark): string | null =>
  typeof mark.data['text'] === 'string' ? mark.data['text'] : null;

/**
 * Matches user message marks that predate session-file references to the file's prompt lines,
 * by text and in order: a line holds one message, or several sent together and joined by a
 * blank line, which number their blocks 0..n-1. Lines and marks already matched stay so; a line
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
  const open = (mark: AgentMark | undefined): mark is AgentMark =>
    mark !== undefined && mark.claudeUuid === null && markText(mark) !== null;
  const matches: UserMarkMatch[] = [];
  let next = 0;
  for (const line of lines) {
    const claimed = claimedUpTo.get(line.uuid);
    if (claimed !== undefined) {
      next = Math.max(next, claimed + 1);
      continue;
    }
    const lineText = line.blocks.join(BATCH_SEPARATOR);
    const run = findRun(users, next, lineText.trim(), open);
    if (!run) continue;
    const [start, end] = run;
    const single = end === start;
    for (let i = start; i <= end; i++) {
      const mark = users[i];
      if (!mark) continue;
      matches.push({
        id: mark.id,
        claudeUuid: line.uuid,
        blockIndex: i - start,
        clearText: single && line.blocks.length === 1 && markText(mark) === lineText,
      });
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
      joined = end === start ? (markText(mark) ?? '') : joined + BATCH_SEPARATOR + markText(mark);
      const trimmed = joined.trim();
      if (trimmed === target) return [start, end];
      if (!target.startsWith(joined.trimStart())) break;
    }
  }
  return null;
};

export interface LegacyPruneDeps {
  repos: Pick<Repositories, 'marks' | 'legacyEntries'>;
  transcripts: Pick<TranscriptService, 'sessionFiles'>;
  logger: Pick<Logger, 'info' | 'warn'>;
}

export interface LegacyPruneResult {
  agents: number;
  /** Content rows removed because a session file holds them, or because a subagent made them. */
  deleted: number;
  /** Rows found in no file, kept as the archive. */
  kept: number;
  /** User messages matched to their session-file line. */
  matched: number;
}

/**
 * Removes the chat content rows stored before transcripts were read from session files, for
 * each agent that still has some: rows a session file holds and all subagent rows go, the rest
 * stay as the agent's archive. User messages are tied to their file lines first. Safe to run
 * again; a second run changes nothing.
 */
export const pruneLegacyEntries = async (deps: LegacyPruneDeps): Promise<LegacyPruneResult> => {
  const { repos, logger } = deps;
  const result: LegacyPruneResult = { agents: 0, deleted: 0, kept: 0, matched: 0 };
  for (const agentId of await repos.legacyEntries.agentIdsWithEntries()) {
    try {
      const one = await pruneAgent(deps, agentId);
      result.agents++;
      result.deleted += one.deleted;
      result.kept += one.kept;
      result.matched += one.matched;
    } catch (err) {
      if (err instanceof NotFoundError) continue;
      logger.warn({ err, agentId }, 'pruning archived transcript rows failed');
    }
  }
  return result;
};

const pruneAgent = async (
  { repos, transcripts }: LegacyPruneDeps,
  agentId: AgentId,
): Promise<Omit<LegacyPruneResult, 'agents'>> => {
  const [files, rows, marks] = await Promise.all([
    transcripts.sessionFiles(agentId),
    repos.legacyEntries.listByAgent(agentId),
    repos.marks.listByAgent(agentId),
  ]);
  const indexes = files.flatMap((f) => (f.file ? [f.file] : []));
  const lines = indexes.flatMap((index) => [...index.userLines()]);
  const matches = matchUserMarks(marks, lines);
  for (const m of matches) {
    await repos.marks.setClaudeRef(m.id, m.claudeUuid, m.blockIndex);
    if (m.clearText) await repos.marks.clearText(m.id);
  }
  const gone = rows.filter(
    (row) =>
      (row.kind === 'tool_call' && row.parentToolUseId !== null) ||
      indexes.some((index) => index.entry(row.id) !== undefined),
  );
  await repos.legacyEntries.deleteByIds(gone.map((row) => row.id));
  return { deleted: gone.length, kept: rows.length - gone.length, matched: matches.length };
};
