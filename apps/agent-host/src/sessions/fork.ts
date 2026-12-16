import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type {
  AgentMarkDraft,
  AgentSession,
  Clock,
  Repositories,
  TransactionRunner,
} from '@modelboard/core';
import type { Agent, AgentEntry, AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { AgentRecords } from './agent-records.ts';
import { UnforkableSessionError } from './fork-errors.ts';
import { findSessionFile, transcriptPath } from './transcripts.ts';

/** What the SDK's `forkSession` needs; `configDir` holds the source session's file. */
export interface ForkRequest {
  sessionId: string;
  /** The project folder. */
  dir: string;
  /** The last line the fork keeps. */
  upToMessageId: string;
  configDir: string;
  title: string;
}

/**
 * Copies a Claude session file into a new session; resolves to the new session's id. Rejects
 * with UnforkableSessionError when the session's data cannot be forked.
 */
export type SessionForker = (request: ForkRequest) => Promise<string>;

const FORK_TIMEOUT_MS = 50_000;

const ForkOutput = z.union([
  z.object({ sessionId: z.string().min(1) }),
  z.object({ unforkable: z.string() }),
]);

/**
 * The child script (`fork-session`): built beside this module in a release, run through tsx
 * from the sources in development.
 */
const forkScript = (): { path: string; nodeArgs: string[] } =>
  import.meta.url.endsWith('.ts')
    ? {
        path: join(import.meta.dirname, 'fork-session.ts'),
        nodeArgs: ['--import', import.meta.resolve('tsx')],
      }
    : { path: join(import.meta.dirname, 'fork-session.js'), nodeArgs: [] };

/**
 * Runs `forkSession` in a child process: the SDK reads CLAUDE_CONFIG_DIR from the environment
 * when called, and the config dir differs per account.
 */
export const childProcessForker: SessionForker = async (request) => {
  const { path, nodeArgs } = forkScript();
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [...nodeArgs, path, request.sessionId, request.dir, request.upToMessageId, request.title],
    {
      env: { ...process.env, CLAUDE_CONFIG_DIR: request.configDir },
      timeout: FORK_TIMEOUT_MS,
    },
  );
  const output = ForkOutput.parse(JSON.parse(stdout));
  if ('unforkable' in output) throw new UnforkableSessionError(output.unforkable);
  return output.sessionId;
};

/** The fields of a session-file line the fork reads. */
export interface Line {
  uuid: string;
  parentUuid: string | null;
  /** A queued prompt's attachment: the uuid of the message it carries. */
  sourceUuid: string | null;
  /** In a forked file: the uuid of the line it was copied from. */
  forkedFrom: string | null;
}

const RawLine = z.object({
  uuid: z.string(),
  parentUuid: z.string().nullable().optional(),
  attachment: z.object({ source_uuid: z.string().optional() }).optional(),
  forkedFrom: z.object({ messageUuid: z.string() }).optional(),
});

export const readLines = async (path: string): Promise<Line[]> => {
  const text = await readFile(path, 'utf8');
  return text.split('\n').flatMap((raw) => {
    if (!raw.includes('"uuid"')) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    const line = RawLine.safeParse(parsed);
    if (!line.success) return [];
    return [
      {
        uuid: line.data.uuid,
        parentUuid: line.data.parentUuid ?? null,
        sourceUuid: line.data.attachment?.source_uuid ?? null,
        forkedFrom: line.data.forkedFrom?.messageUuid ?? null,
      },
    ];
  });
};

/** The config dir of a session file's path (`<dir>/projects/<slug>/<id>.jsonl`). */
export const configDirOf = (path: string): string => dirname(dirname(dirname(path)));

export interface TranscriptForkDeps {
  repos: Repositories;
  tx: TransactionRunner;
  /** The host-owned runtime write; it publishes the agent. */
  records: Pick<AgentRecords, 'updateRuntime' | 'writeMark'>;
  clock: Clock;
  /** Every Claude config directory a session file may be in. */
  configDirs: () => Promise<string[]>;
  /** An agent's whole merged transcript, in seq order. */
  transcript: (agentId: AgentId) => Promise<AgentEntry[]>;
  forker: SessionForker;
  logger: Pick<Logger, 'info' | 'warn'>;
}

interface Source {
  session: AgentSession;
  path: string;
  lines: Line[];
  /** The line the fork keeps last. */
  forkPoint: string;
}

/** The session file holding the line of an owner's message, and that line. */
export interface MessageLine {
  session: AgentSession;
  path: string;
  lines: Line[];
  line: Line;
}

/** Where the agent's message `entryId` is in its session files; null when no file holds it. */
export const findMessageLine = async (
  deps: Pick<TranscriptForkDeps, 'repos' | 'configDirs'>,
  agent: Agent,
  entryId: EntryId,
): Promise<MessageLine | null> => {
  const { repos } = deps;
  const [mark, sessions, project, dirs] = await Promise.all([
    repos.marks.findById(entryId),
    repos.sessions.listByAgent(agent.id),
    repos.projects.findById(agent.projectId),
    deps.configDirs(),
  ]);
  if (!project) return null;
  const lineUuid =
    mark?.agentId === agent.id && mark.claudeUuid !== null
      ? mark.claudeUuid
      : (entryId.split(':')[0] ?? entryId);
  for (const session of sessions.toReversed()) {
    const path = await findSessionFile(
      session.claudeSessionId,
      project.path,
      session.configDir,
      dirs,
    );
    if (path === null) continue;
    const lines = await readLines(path);
    const line = lines.find((l) => l.uuid === lineUuid || l.sourceUuid === lineUuid);
    if (line) return { session, path, lines, line };
  }
  return null;
};

/**
 * Puts a fork's conversation in place (`Agent.forkedFrom`): a copy of the original's Claude
 * session up to just before the message becomes the fork's session, with the original's marks
 * from before it. Done once the fork has a session; a message that no session file holds, or
 * that opened its conversation, leaves the fork to start fresh with only its note, and so does a
 * session the SDK cannot fork, with a notice in the fork's transcript.
 *
 * Runs once at a time per agent in this process; across processes the first to record the
 * session wins.
 */
export const makeTranscriptFork = (deps: TranscriptForkDeps) => {
  const running = new Map<AgentId, Promise<void>>();

  /** Sets the fork's Claude session, unless its worker has started one meanwhile. */
  const setSession = (agentId: AgentId, sessionId: string): Promise<Agent> =>
    deps.records.updateRuntime(agentId, (agent) =>
      agent.claudeSessionId === null ? { claudeSessionId: sessionId } : {},
    );

  /** Marks a fork whose session could not be copied; it then counts as done. */
  const notCopiedId = (agentId: AgentId): EntryId => `fork-not-copied:${agentId}` as EntryId;

  /** The original's session file holding the message's line, and that line's parent. */
  const findSource = async (from: Agent, entryId: EntryId): Promise<Source | null> => {
    const found = await findMessageLine(deps, from, entryId);
    const forkPoint = found?.line.parentUuid ?? null;
    return found && forkPoint !== null ? { ...found, forkPoint } : null;
  };

  /**
   * The original's marks before the message, in its forked session, as the fork's: new ids, and
   * anchors and lines moved to the copied lines. Undecided permission requests stay behind.
   */
  const copiedMarks = async (
    agent: Agent,
    from: Agent,
    entryId: EntryId,
    source: Source,
    forkedPath: string,
  ): Promise<Omit<AgentMarkDraft, 'sessionOrdinal'>[]> => {
    const [entries, marks, forked] = await Promise.all([
      deps.transcript(from.id),
      deps.repos.marks.listByAgent(from.id),
      readLines(forkedPath),
    ]);
    const byId = new Map(entries.map((e) => [e.id as string, e]));
    const before = byId.get(entryId)?.seq;
    if (before === undefined) return [];
    const sourceUuidOf = new Map(source.lines.map((l) => [l.uuid, l.sourceUuid]));
    const uuids = new Map<string, string>();
    for (const line of forked) {
      if (line.forkedFrom === null) continue;
      uuids.set(line.forkedFrom, line.uuid);
      const oldSource = sourceUuidOf.get(line.forkedFrom);
      if (oldSource && line.sourceUuid) uuids.set(oldSource, line.sourceUuid);
    }
    const kept = marks.filter((m) => {
      const entry = byId.get(m.id);
      if (!entry || entry.seq >= before || m.sessionOrdinal !== source.session.ordinal) {
        return false;
      }
      // Earlier messages on the line of the one forked from: the copy ends before that line.
      if (m.kind === 'user_message' && m.claudeUuid !== null && !uuids.has(m.claudeUuid)) {
        return false;
      }
      return !(entry.kind === 'permission_request' && entry.decision === 'pending');
    });
    const ids = new Map<string, EntryId>(kept.map((m) => [m.id, randomUUID() as EntryId]));
    const remap = (id: string): string => {
      const direct = ids.get(id) ?? uuids.get(id);
      if (direct !== undefined) return direct;
      const compacted = /^compacted:(.+)$/.exec(id);
      if (compacted?.[1] !== undefined && uuids.has(compacted[1])) {
        return `compacted:${uuids.get(compacted[1]) ?? ''}`;
      }
      const block = /^([^:]+):(\d+)$/.exec(id);
      const blockUuid = block?.[1] === undefined ? undefined : uuids.get(block[1]);
      return blockUuid === undefined ? id : `${blockUuid}:${block?.[2] ?? ''}`;
    };
    return kept.map((m) => {
      const id = ids.get(m.id) ?? m.id;
      return {
        id,
        agentId: agent.id,
        kind: m.kind,
        afterEntryId: m.afterEntryId === null ? null : (remap(m.afterEntryId) as EntryId),
        claudeUuid: m.claudeUuid === null ? null : (uuids.get(m.claudeUuid) ?? m.claudeUuid),
        blockIndex: m.blockIndex,
        data: m.kind === 'permission_request' ? { ...m.data, requestId: id } : m.data,
        createdAt: m.createdAt,
      };
    });
  };

  const fork = async (agentId: AgentId): Promise<void> => {
    const { repos } = deps;
    const [agent, sessions] = await Promise.all([
      repos.agents.findById(agentId),
      repos.sessions.listByAgent(agentId),
    ]);
    // A rewound fork holds what the rewind kept, or nothing; copying again would undo it.
    if (!agent?.forkedFrom || agent.rewinds.length > 0) return;
    const recorded = sessions.at(-1);
    if (recorded) {
      // The session was recorded but setting it on the agent did not happen.
      if (agent.claudeSessionId === null) await setSession(agentId, recorded.claudeSessionId);
      return;
    }
    if (agent.claudeSessionId !== null) return;
    if (await repos.marks.findById(notCopiedId(agentId))) return;
    const { entryId } = agent.forkedFrom;
    const from = await repos.agents.findById(agent.forkedFrom.agentId);
    const project = from && (await repos.projects.findById(from.projectId));
    const source = from && (await findSource(from, entryId));
    if (!from || !project || !source) {
      deps.logger.info({ agentId, entryId }, 'nothing to copy for the fork; it starts fresh');
      return;
    }
    const configDir = configDirOf(source.path);
    let sessionId: string;
    try {
      sessionId = await deps.forker({
        sessionId: source.session.claudeSessionId,
        dir: project.path,
        upToMessageId: source.forkPoint,
        configDir,
        title: agent.title,
      });
    } catch (err) {
      if (!(err instanceof UnforkableSessionError)) throw err;
      deps.logger.warn({ err, agentId, entryId }, 'the fork could not copy the conversation');
      await deps.records.writeMark(agentId, {
        id: notCopiedId(agentId),
        kind: 'notice',
        text: 'The conversation could not be copied; this chat starts without it.',
      });
      return;
    }
    const marks = await copiedMarks(
      agent,
      from,
      entryId,
      source,
      transcriptPath(configDir, project.path, sessionId),
    );
    const recordedId = await deps.tx.run(async (r) => {
      // Another process (the host, or the fork's worker) may have forked it meanwhile.
      const other = (await r.sessions.listByAgent(agentId)).at(-1);
      if (other) return other.claudeSessionId;
      const { ordinal } = await r.sessions.upsert(agentId, sessionId, deps.clock.now(), configDir);
      for (const mark of marks) await r.marks.insert({ ...mark, sessionOrdinal: ordinal });
      return sessionId;
    });
    if (recordedId !== sessionId) {
      deps.logger.info(
        { agentId, sessionId, recordedId },
        'the fork was copied elsewhere meanwhile; this copy is left unused',
      );
    }
    await setSession(agentId, recordedId);
  };

  return (agentId: AgentId): Promise<void> => {
    const known = running.get(agentId);
    if (known) return known;
    const work = fork(agentId).finally(() => running.delete(agentId));
    running.set(agentId, work);
    return work;
  };
};

export type TranscriptFork = ReturnType<typeof makeTranscriptFork>;
