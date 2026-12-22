import { stat } from 'node:fs/promises';
import { InvalidInputError, NotFoundError } from '@modelboard/core';
import type { Clock, Repositories } from '@modelboard/core';
import { isProvisionalSeq, SPAN } from '@modelboard/shared';
import type { Agent, AgentEntry, AgentId, AgentRewind, RewindAgentInput } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { AgentRecords } from './agent-records.ts';
import { UnforkableSessionError } from './fork-errors.ts';
import { configDirOf, findMessageLine } from './fork.ts';
import type { SessionForker } from './fork.ts';
import { transcriptPath } from './transcripts.ts';

/** Blocks of a line beyond this share its last key (`fileKey`). */
const MAX_BLOCK = 63;

export interface RewindDeps {
  repos: Repositories;
  records: Pick<AgentRecords, 'updateRuntime'>;
  clock: Clock;
  /** Every Claude config directory a session file may be in. */
  configDirs: () => Promise<string[]>;
  /** An agent's whole merged transcript, in seq order. */
  transcript: (agentId: AgentId) => Promise<AgentEntry[]>;
  forker: SessionForker;
  /** Ends the agent's turn and background jobs; resolves once its worker has exited. */
  stopWorker: (agentId: AgentId) => Promise<void>;
  /** On the hub: rewinds a machine's chat on that machine, which holds its session files. */
  remote?: {
    rewind: (machineId: string, agentId: AgentId, input: RewindAgentInput) => Promise<Agent>;
  };
  logger: Pick<Logger, 'info'>;
}

/** The block of a message within its line: the mark's, or the suffix of a file message's id. */
const blockOf = (entryId: string, markBlock: number | null | undefined): number => {
  if (markBlock !== undefined && markBlock !== null) return markBlock;
  const suffix = /:(\d+)$/.exec(entryId)?.[1];
  return suffix === undefined ? 0 : Number(suffix);
};

/**
 * Rewinds a chat to one of the owner's messages (`Agent.rewinds`): that message and everything
 * after it leave the conversation, which Claude continues from just before it. The agent's worker
 * stops first, so its turn and background jobs end. A copy of the session up to the message
 * becomes the agent's session; a message that opened its session leaves the agent to start a new
 * one. Files the turns changed stay as they are. Runs once at a time per agent; a repeat of a
 * rewind's id answers the agent.
 */
export const makeRewind = (deps: RewindDeps) => {
  const running = new Map<AgentId, Promise<unknown>>();

  /** The runtime a rewind leaves: no turn, no background jobs, the session it continues in. */
  const settle = (agentId: AgentId, claudeSessionId: string | null): Promise<Agent> =>
    deps.records.updateRuntime(agentId, () => ({
      claudeSessionId,
      status: 'idle',
      backgroundJobs: 0,
      backgroundTasks: [],
      waitingPrompts: 0,
      context: null,
    }));

  /** The machine stops the agent and rewinds it; the hub keeps a copy of what it recorded. */
  const rewindOnMachine = async (
    machineId: string,
    agentId: AgentId,
    input: RewindAgentInput,
  ): Promise<Agent> => {
    if (!deps.remote) throw new InvalidInputError('This computer cannot reach the chat’s machine');
    const there = await deps.remote.rewind(machineId, agentId, input);
    const record = there.rewinds.find((r) => r.id === input.rewindId);
    if (!record) throw new Error(`The machine did not record rewind ${input.rewindId}`);
    await deps.repos.agents.addRewind(agentId, record, deps.clock.now());
    return settle(agentId, there.claudeSessionId);
  };

  const rewind = async (agentId: AgentId, input: RewindAgentInput): Promise<Agent> => {
    const { repos } = deps;
    const agent = await repos.agents.findById(agentId);
    if (!agent) throw new NotFoundError('agent', agentId);
    if (agent.rewinds.some((r) => r.id === input.rewindId)) return agent;
    const machineId = (await repos.agents.machineOf([agentId])).get(agentId) ?? null;
    if (machineId !== null) return rewindOnMachine(machineId, agentId, input);
    const find = async () => (await deps.transcript(agentId)).find((e) => e.id === input.entryId);
    const entry = await find();
    if (entry?.kind !== 'user_message' || entry.source !== 'user') {
      throw new InvalidInputError('Only a message the owner sent can be rewound to');
    }
    if (isProvisionalSeq(entry.seq) || entry.seq < SPAN) {
      throw new InvalidInputError('The message is not saved in the conversation yet');
    }
    await deps.stopWorker(agentId);
    const [project, line, mark, sessions] = await Promise.all([
      repos.projects.findById(agent.projectId),
      findMessageLine(deps, agent, input.entryId),
      repos.marks.findById(input.entryId),
      repos.sessions.listByAgent(agentId),
    ]);
    if (!project) throw new NotFoundError('project', agent.projectId);
    const ordinal = Math.floor(entry.seq / SPAN);
    if (line?.session.ordinal !== ordinal) {
      throw new InvalidInputError('The message is not in the conversation’s files');
    }
    // The whole line goes: messages that went in with this one are part of the same prompt.
    const block = blockOf(input.entryId, mark?.agentId === agentId ? mark.blockIndex : null);
    const fromSeq = entry.seq - Math.min(block, MAX_BLOCK);

    let sessionId: string | null = null;
    let untilOrdinal = Math.max(0, ...sessions.map((s) => s.ordinal)) + 1;
    let copiedBytes = 0;
    if (line.line.parentUuid !== null) {
      const configDir = configDirOf(line.path);
      try {
        sessionId = await deps.forker({
          sessionId: line.session.claudeSessionId,
          dir: project.path,
          upToMessageId: line.line.parentUuid,
          configDir,
          title: agent.title,
        });
      } catch (err) {
        if (!(err instanceof UnforkableSessionError)) throw err;
        throw new InvalidInputError(`The conversation could not be rewound: ${err.message}`);
      }
      copiedBytes = (await stat(transcriptPath(configDir, project.path, sessionId))).size;
      ({ ordinal: untilOrdinal } = await repos.sessions.upsert(
        agentId,
        sessionId,
        deps.clock.now(),
        configDir,
      ));
    }
    const now = deps.clock.now();
    const record: AgentRewind = {
      id: input.rewindId,
      entryId: input.entryId,
      fromSeq,
      untilOrdinal,
      copiedBytes,
      at: now,
    };
    await repos.agents.addRewind(agentId, record, now);
    deps.logger.info({ agentId, ...record, sessionId }, 'chat rewound');
    return settle(agentId, sessionId);
  };

  return (agentId: AgentId, input: RewindAgentInput): Promise<Agent> => {
    const previous = running.get(agentId) ?? Promise.resolve();
    const work = previous.then(() => rewind(agentId, input));
    const settled = work
      .catch(() => undefined)
      .finally(() => {
        if (running.get(agentId) === settled) running.delete(agentId);
      });
    running.set(agentId, settled);
    return work;
  };
};

export type Rewind = ReturnType<typeof makeRewind>;
