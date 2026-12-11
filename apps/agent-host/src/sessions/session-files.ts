import type { Clock, Repositories } from '@modelboard/core';
import type { AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { SessionFileIndex } from '../runtime/session-file.ts';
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
}

export interface SessionFiles {
  current(agentId: AgentId): Promise<CurrentSession>;
}

export const anchorAtEnd = (session: CurrentSession): MarkAnchor => ({
  sessionOrdinal: session.ordinal,
  afterEntryId: session.index?.lastEntryId ?? null,
});

/** Finds the newest copy of an agent's latest session file. */
export class AgentSessionFiles implements SessionFiles {
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #configDirs: () => Promise<string[]>;
  readonly #logger: Pick<Logger, 'warn'>;

  /** `configDirs`: every Claude config directory a session file may be in. */
  constructor(
    repos: Repositories,
    clock: Clock,
    configDirs: () => Promise<string[]>,
    logger: Pick<Logger, 'warn'>,
  ) {
    this.#repos = repos;
    this.#clock = clock;
    this.#configDirs = configDirs;
    this.#logger = logger;
  }

  async current(agentId: AgentId): Promise<CurrentSession> {
    const agent = await this.#repos.agents.findById(agentId);
    if (!agent?.claudeSessionId) return { ordinal: null, index: null };
    const [workspace, session, dirs] = await Promise.all([
      this.#repos.workspaces.findById(agent.workspaceId),
      this.#repos.sessions.upsert(agentId, agent.claudeSessionId, this.#clock.now()),
      this.#configDirs(),
    ]);
    if (!workspace) return { ordinal: session.ordinal, index: null };
    const path = await findSessionFile(
      session.claudeSessionId,
      workspace.path,
      session.configDir,
      dirs,
    );
    if (path === null) return { ordinal: session.ordinal, index: null };
    const index = new SessionFileIndex(path, this.#logger);
    try {
      await index.update();
    } catch (err) {
      this.#logger.warn({ err, agentId, path }, 'reading the session file failed');
    }
    return { ordinal: session.ordinal, index };
  }
}
