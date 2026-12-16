import type { Clock, Repositories } from '@modelboard/core';
import type { AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { SessionFileIndex } from '../runtime/session-file.ts';
import { copiedBytesOf } from './transcript-merge.ts';
import { findSessionFile } from './transcripts.ts';

/** Where a mark sits: its session (null before the agent has one) and the item it follows. */
export interface MarkAnchor {
  sessionOrdinal: number | null;
  /** Null only while the session has nothing yet: such marks go before everything in it. */
  afterEntryId: EntryId | null;
}

/** The agent's latest Claude session and an up-to-date index of its file. */
export interface CurrentSession {
  ordinal: number | null;
  index: SessionFileIndex | null;
  /** The start of the file a rewind copied from earlier sessions (`TranscriptBand`). */
  copiedBytes?: number;
}

export interface SessionFiles {
  current(agentId: AgentId): Promise<CurrentSession>;
}

export const anchorAtEnd = (session: CurrentSession): MarkAnchor => ({
  sessionOrdinal: session.ordinal,
  afterEntryId: session.index?.lastEntryId ?? null,
});

/** About how many bytes of session files the host's cached indexes may cover together. */
export const DEFAULT_MAX_CACHED_BYTES = 256 * 1024 * 1024;

/**
 * Indexes of session files, kept between reads so each read parses only what was appended.
 * The least recently used go first once they cover more than `maxBytes` of file.
 */
export class SessionFileIndexes {
  readonly #logger: Pick<Logger, 'warn'>;
  readonly #maxBytes: number;
  /** In use order, oldest first. */
  readonly #indexes = new Map<string, SessionFileIndex>();

  constructor(logger: Pick<Logger, 'warn'>, maxBytes = DEFAULT_MAX_CACHED_BYTES) {
    this.#logger = logger;
    this.#maxBytes = maxBytes;
  }

  /** The index of the file at `path`, updated; null (and not kept) if the file is absent. */
  async get(path: string): Promise<SessionFileIndex | null> {
    let index = this.#indexes.get(path);
    if (index) this.#indexes.delete(path);
    else index = new SessionFileIndex(path, this.#logger);
    this.#indexes.set(path, index);
    await index.update();
    if (index.exists) return index;
    if (this.#indexes.get(path) === index) this.#indexes.delete(path);
    return null;
  }

  /** Drops the least recently used indexes, apart from `keep`, until under the cap. */
  evict(keep: ReadonlySet<SessionFileIndex>): void {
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

/** Finds the newest copy of an agent's latest session file. */
export class AgentSessionFiles implements SessionFiles {
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #configDirs: () => Promise<string[]>;
  readonly #logger: Pick<Logger, 'warn'>;
  readonly #indexes: SessionFileIndexes;

  /**
   * `configDirs`: every Claude config directory a session file may be in. `indexes`: the cache
   * to share with the process's transcript reads.
   */
  constructor(
    repos: Repositories,
    clock: Clock,
    configDirs: () => Promise<string[]>,
    logger: Pick<Logger, 'warn'>,
    indexes: SessionFileIndexes = new SessionFileIndexes(logger),
  ) {
    this.#repos = repos;
    this.#clock = clock;
    this.#configDirs = configDirs;
    this.#logger = logger;
    this.#indexes = indexes;
  }

  async current(agentId: AgentId): Promise<CurrentSession> {
    const agent = await this.#repos.agents.findById(agentId);
    if (!agent?.claudeSessionId) return { ordinal: null, index: null };
    const [project, session, dirs] = await Promise.all([
      this.#repos.projects.findById(agent.projectId),
      this.#repos.sessions.upsert(agentId, agent.claudeSessionId, this.#clock.now()),
      this.#configDirs(),
    ]);
    if (!project) return { ordinal: session.ordinal, index: null };
    const copiedBytes = copiedBytesOf(agent.rewinds, session.ordinal);
    const path = await findSessionFile(
      session.claudeSessionId,
      project.path,
      session.configDir,
      dirs,
    );
    if (path === null) return { ordinal: session.ordinal, index: null };
    try {
      const index = await this.#indexes.get(path);
      if (index) this.#indexes.evict(new Set([index]));
      return { ordinal: session.ordinal, index, copiedBytes };
    } catch (err) {
      this.#logger.warn({ err, agentId, path }, 'reading the session file failed');
      return { ordinal: session.ordinal, index: null };
    }
  }
}
