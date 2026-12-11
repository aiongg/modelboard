import { stat } from 'node:fs/promises';
import { NotFoundError } from '@modelboard/core';
import type { AccountDirectory, AgentMark, AgentSession, Repositories } from '@modelboard/core';
import { ENTRIES_PAGE_MAX } from '@modelboard/shared';
import type { AgentEntry, AgentEntryDraft, AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { SessionFileIndex } from '../runtime/session-file.ts';
import { entriesAfter, mergeTranscript } from './transcript-merge.ts';
import type { TranscriptBand, TranscriptMark } from './transcript-merge.ts';
import { transcriptPath } from './transcripts.ts';

/** About how many bytes of session files the cached indexes may cover together. */
const DEFAULT_MAX_CACHED_BYTES = 256 * 1024 * 1024;

const MISSING_TEXT = 'Claude Code removed this part of the conversation.';

export interface TranscriptServiceDeps {
  repos: Pick<Repositories, 'agents' | 'workspaces' | 'sessions' | 'marks' | 'legacyEntries'>;
  /** Every Claude config directory a session file may be in. */
  configDirs: () => Promise<string[]>;
  /** The worker's live tail; null when the agent has no worker. */
  liveTail: (agentId: AgentId) => Promise<AgentEntry[] | null>;
  logger: Pick<Logger, 'warn'>;
  maxCachedBytes?: number;
}

/** One of an agent's Claude sessions and its file; null when no copy of the file exists. */
export interface SessionFile {
  session: AgentSession;
  file: SessionFileIndex | null;
}

/** Every Claude config directory: the default one, then each account's. */
export const accountConfigDirs = async (
  accounts: AccountDirectory,
  defaultDir: string,
  logger: Pick<Logger, 'warn'>,
): Promise<string[]> => {
  try {
    const list = await accounts.list();
    const dirs = await Promise.all(list.map((a) => accounts.configDir(a.name)));
    return [defaultDir, ...dirs];
  } catch (err) {
    logger.warn({ err }, 'listing accounts failed');
    return [defaultDir];
  }
};

/** A mark row as the transcript merge takes it. */
export const toTranscriptMark = (mark: AgentMark): TranscriptMark => {
  const draft = {
    ...(mark.kind === 'user_message' && { text: '', source: 'user' }),
    ...mark.data,
    id: mark.id,
    agentId: mark.agentId,
    kind: mark.kind,
    createdAt: mark.createdAt,
  } as AgentEntryDraft;
  return {
    entry: draft,
    seq: mark.seq,
    sessionOrdinal: mark.sessionOrdinal,
    afterEntryId: mark.afterEntryId,
    claudeUuid: mark.claudeUuid,
    blockIndex: mark.blockIndex,
  };
};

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

/**
 * Serves agent transcripts read from Claude Code's session files, merged with the marks stored
 * in the database, archived rows from before, and the worker's live tail. Keeps an index per
 * session file, least recently used first out once they cover more than `maxCachedBytes`.
 */
export class TranscriptService {
  readonly #d: TranscriptServiceDeps;
  readonly #maxBytes: number;
  /** In use order, oldest first. */
  readonly #indexes = new Map<string, SessionFileIndex>();

  constructor(deps: TranscriptServiceDeps) {
    this.#d = deps;
    this.#maxBytes = deps.maxCachedBytes ?? DEFAULT_MAX_CACHED_BYTES;
  }

  /** The agent's entries with seq above `after`, at most ENTRIES_PAGE_MAX of them. */
  async listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]> {
    const { repos } = this.#d;
    const [files, marks, legacy, live] = await Promise.all([
      this.sessionFiles(agentId),
      repos.marks.listByAgent(agentId),
      repos.legacyEntries.listByAgent(agentId),
      this.#d.liveTail(agentId),
    ]);
    const bands: TranscriptBand[] = files.map(({ session, file }) => ({
      ordinal: session.ordinal,
      file,
    }));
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
    const latest = files.at(-1);
    for (const { session, file } of files) {
      // While a worker runs, its newest session's file may not be written yet.
      if (file === null && !(live !== null && session === latest?.session)) {
        transcriptMarks.push(missingNotice(agentId, session));
      }
    }
    const entries = mergeTranscript({
      agentId,
      bands,
      marks: transcriptMarks,
      legacy,
      live: live ?? [],
    });
    return entriesAfter(entries, after, ENTRIES_PAGE_MAX);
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
    this.#evict(new Set(files.flatMap((f) => (f.file ? [f.file] : []))));
    return files;
  }

  /**
   * The session's file: in its recorded config dir if it is there, else the largest copy in
   * any config dir.
   */
  async #locate(
    session: AgentSession,
    cwd: string,
    dirs: readonly string[],
  ): Promise<SessionFileIndex | null> {
    const id = session.claudeSessionId;
    if (session.configDir !== null) {
      const index = await this.#updated(transcriptPath(session.configDir, cwd, id));
      if (index) return index;
    }
    const paths = [...new Set(dirs.map((dir) => transcriptPath(dir, cwd, id)))];
    const sizes = await Promise.all(
      paths.map((path) =>
        stat(path).then(
          (s) => (s.isFile() ? s.size : -1),
          () => -1,
        ),
      ),
    );
    let best = -1;
    sizes.forEach((size, i) => {
      if (size >= 0 && (best < 0 || size > (sizes[best] ?? -1))) best = i;
    });
    const path = paths[best];
    return path === undefined ? null : this.#updated(path);
  }

  /** The cached index of the file at `path`, updated; null (and not cached) if it is absent. */
  async #updated(path: string): Promise<SessionFileIndex | null> {
    let index = this.#indexes.get(path);
    if (index) this.#indexes.delete(path);
    else index = new SessionFileIndex(path, this.#d.logger);
    this.#indexes.set(path, index);
    await index.update();
    if (index.exists) return index;
    if (this.#indexes.get(path) === index) this.#indexes.delete(path);
    return null;
  }

  #evict(keep: ReadonlySet<SessionFileIndex>): void {
    let total = 0;
    for (const index of this.#indexes.values()) total += index.size;
    for (const [path, index] of this.#indexes) {
      if (total <= this.#maxBytes) return;
      if (keep.has(index)) continue;
      this.#indexes.delete(path);
      total -= index.size;
    }
  }
}
