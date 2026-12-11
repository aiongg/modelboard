import { NotFoundError } from '@modelboard/core';
import type {
  AgentMark,
  AgentSession,
  Repositories,
  TranscriptReader,
  TransactionRunner,
} from '@modelboard/core';
import { ENTRIES_PAGE_MAX } from '@modelboard/shared';
import type { AgentEntry, AgentEntryKind, AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { matchUserMarks } from './legacy-entries.ts';
import type { SessionFileIndex } from '../runtime/session-file.ts';
import { SessionFileIndexes } from './session-files.ts';
import { entriesAfter, mergeTranscript, toTranscriptMark } from './transcript-merge.ts';
import type { TranscriptBand, TranscriptMark } from './transcript-merge.ts';
import { findSessionFile } from './transcripts.ts';

const MISSING_TEXT = 'Claude Code removed this part of the conversation.';

export interface TranscriptServiceDeps {
  repos: Pick<Repositories, 'agents' | 'workspaces' | 'sessions' | 'marks' | 'legacyEntries'>;
  /** Reads marks and legacy rows together, so a prune moving rows between them is seen whole. */
  tx: TransactionRunner;
  /** Every Claude config directory a session file may be in. */
  configDirs: () => Promise<string[]>;
  /** The worker's live tail; null when the agent has no worker. */
  liveTail: (agentId: AgentId) => Promise<AgentEntry[] | null>;
  logger: Pick<Logger, 'warn'>;
  /** The session file index cache; by default one of its own, of the default size. */
  indexes?: SessionFileIndexes;
}

/** One of an agent's Claude sessions and its file; null when no copy of the file exists. */
export interface SessionFile {
  session: AgentSession;
  file: SessionFileIndex | null;
}

const missingNotice = (agentId: AgentId, session: AgentSession): TranscriptMark => ({
  entry: {
    id: `transcript-missing:${session.claudeSessionId}` as EntryId,
    agentId,
    kind: 'notice',
    text: MISSING_TEXT,
    createdAt: session.createdAt,
  },
  // Before every real mark (they count from 1), so it heads its session.
  seq: 0,
  sessionOrdinal: session.ordinal,
  afterEntryId: null,
  claudeUuid: null,
  blockIndex: null,
});

/** A late user message row in the shape of a mark that has no line yet. */
const toLateMessageMark = (row: AgentEntry): AgentMark => {
  const { id, agentId, seq, kind, createdAt, ...data } = row;
  return {
    id,
    agentId,
    seq,
    kind: kind as 'user_message',
    sessionOrdinal: null,
    afterEntryId: null,
    claudeUuid: null,
    blockIndex: null,
    data,
    createdAt,
  };
};

const ofKinds = (
  entries: AgentEntry[],
  kinds: readonly AgentEntryKind[] | undefined,
): AgentEntry[] => (kinds === undefined ? entries : entries.filter((e) => kinds.includes(e.kind)));

/**
 * Serves agent transcripts read from Claude Code's session files, merged with the marks stored
 * in the database, archived rows from before, and the worker's live tail.
 */
export class TranscriptService implements TranscriptReader {
  readonly #d: TranscriptServiceDeps;
  readonly #indexes: SessionFileIndexes;

  constructor(deps: TranscriptServiceDeps) {
    this.#d = deps;
    this.#indexes = deps.indexes ?? new SessionFileIndexes(deps.logger);
  }

  /** The agent's entries with seq above `after`, at most ENTRIES_PAGE_MAX of them. */
  async listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]> {
    return entriesAfter(await this.#merged(agentId), after, ENTRIES_PAGE_MAX);
  }

  async listFirst(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    return ofKinds(await this.#merged(agentId), kinds).slice(0, limit);
  }

  async listRecent(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    return ofKinds(await this.#merged(agentId), kinds).slice(-limit);
  }

  /** The agent's whole transcript, oldest first. */
  async #merged(agentId: AgentId): Promise<AgentEntry[]> {
    const [files, [marks, rows], live] = await Promise.all([
      this.sessionFiles(agentId),
      this.#d.tx.run((repos) =>
        Promise.all([repos.marks.listByAgent(agentId), repos.legacyEntries.listByAgent(agentId)]),
      ),
      this.#d.liveTail(agentId),
    ]);
    const bands: TranscriptBand[] = files.map(({ session, file }) => ({
      ordinal: session.ordinal,
      file,
    }));
    // Workers of an earlier release keep writing legacy rows after the migration, until they
    // exit. Every archived transcript has marks (its user messages), and the migration and the
    // prune give marks the time of the rows they come from, so rows newer than the newest mark
    // were written later: they are not in the archive but still on their way to the file.
    const newestMark = marks.reduce((t, m) => Math.max(t, Date.parse(m.createdAt)), -Infinity);
    const isLate = (row: AgentEntry): boolean => Date.parse(row.createdAt) > newestMark;
    const legacy = rows.filter((row) => !isLate(row));
    const late = rows.filter(isLate);
    const firstLegacySeq = legacy.find((e) => !(e.kind === 'tool_call' && e.parentToolUseId))?.seq;
    const transcriptMarks = marks.map((m) => {
      const mark = toTranscriptMark(m);
      // A mark copied from the archive that nothing preceded opens the archive band, not its
      // session's band, which comes after every archived row.
      return firstLegacySeq !== undefined &&
        m.afterEntryId === null &&
        m.sessionOrdinal === 1 &&
        m.seq < firstLegacySeq
        ? { ...mark, sessionOrdinal: 0 }
        : mark;
    });
    // An earlier release's worker stores a user message under its own id, not its line's uuid:
    // until the prune ties them together, match them here or the message shows twice.
    const lateMessages = late.flatMap((row) =>
      row.kind === 'user_message' ? [toLateMessageMark(row)] : [],
    );
    const matched = new Set<string>();
    if (lateMessages.length > 0) {
      const lines = files.flatMap(({ file }) => (file ? [...file.userLines()] : []));
      for (const match of matchUserMarks([...marks, ...lateMessages], lines)) {
        const message = lateMessages.find((m) => m.id === match.id);
        if (!message) continue;
        matched.add(match.id);
        transcriptMarks.push(toTranscriptMark({ ...message, ...match }));
      }
    }
    const latest = files.at(-1);
    for (const { session, file } of files) {
      // While a worker runs, its newest session's file may not be written yet.
      if (file === null && !(live !== null && session === latest?.session)) {
        transcriptMarks.push(missingNotice(agentId, session));
      }
    }
    return mergeTranscript({
      agentId,
      bands,
      marks: transcriptMarks,
      legacy,
      lateLegacy: late.filter((row) => !matched.has(row.id)),
      live: live ?? [],
    });
  }

  /** The agent's sessions in order, each with its file's index brought up to date. */
  async sessionFiles(agentId: AgentId): Promise<SessionFile[]> {
    const { repos } = this.#d;
    const [agent, sessions, dirs] = await Promise.all([
      repos.agents.findById(agentId),
      repos.sessions.listByAgent(agentId),
      this.#d.configDirs(),
    ]);
    if (!agent) throw new NotFoundError('agent', agentId);
    if (sessions.length === 0) return [];
    const workspace = await repos.workspaces.findById(agent.workspaceId);
    if (!workspace) throw new NotFoundError('workspace', agent.workspaceId);
    const files = await Promise.all(
      sessions.map(async (session) => ({
        session,
        file: await this.#locate(session, workspace.path, dirs),
      })),
    );
    this.#indexes.evict(new Set(files.flatMap((f) => (f.file ? [f.file] : []))));
    return files;
  }

  /**
   * The session's file: in its recorded config dir if it is there, else the most recently
   * modified copy in any config dir (`findSessionFile`).
   */
  async #locate(
    session: AgentSession,
    cwd: string,
    dirs: readonly string[],
  ): Promise<SessionFileIndex | null> {
    const path = await findSessionFile(session.claudeSessionId, cwd, session.configDir, dirs);
    return path === null ? null : this.#indexes.get(path);
  }
}
