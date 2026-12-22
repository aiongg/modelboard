import { AgentFreshStart, AgentStatus, WorkerTaskSignal } from '@modelboard/shared';
import type {
  AgentId,
  AgentRuntimeFields,
  EntryId,
  MachineId,
  Task,
  Timestamp,
} from '@modelboard/shared';
import type { AgentMark, OutboxOp, Repositories } from '../domain/ports.ts';
import { MARK_KINDS } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';
import { parseBackgroundTasks } from '../domain/agent.ts';

export interface ApplyOptions {
  /**
   * Agents whose hub host holds a live event stream: the stream already published their events,
   * so apply publishes nothing for them.
   */
  hasLiveStream?: (agentId: AgentId) => boolean;
  /**
   * Called once per `worker_exited` op, in order, after the batch is committed: the machine's
   * host found the agent's worker gone mid-turn and reset the agent. `deniedRequests` are the
   * permission requests that were pending.
   */
  workerExited?: (agentId: AgentId, deniedRequests: string[]) => void | Promise<void>;
  /**
   * Called once per `task_signal` op, in order with the `worker_exited` ops, after the batch is
   * committed: a worker on the machine told the host about its agent's task.
   */
  taskSignal?: (agentId: AgentId, signal: WorkerTaskSignal) => void | Promise<void>;
}

export interface ApplyResult {
  /** The machine's cursor after this batch. */
  appliedSeq: number;
  /** Ops this batch applied. */
  applied: number;
  /** Ops for agents the machine does not own (or the hub does not know), or rows that do not parse. */
  refused: number;
  /** The seq of an op this release cannot apply; apply stopped before it. */
  stoppedAt: number | null;
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const int = (v: unknown, fallback = 0): number => (typeof v === 'number' ? v : fallback);
const nullableInt = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** The runtime columns of an agent row a machine captured, as the hub stores them. */
const runtimeOf = (row: Record<string, unknown>): AgentRuntimeFields | null => {
  const status = AgentStatus.safeParse(row['status']);
  const usedTokens = nullableInt(row['context_used_tokens']);
  const maxTokens = nullableInt(row['context_max_tokens']);
  const handoffStart = text(row['handoff_turn_started_at']);
  if (!status.success) return null;
  return {
    claudeSessionId: text(row['claude_session_id']),
    status: status.data,
    turnStartedAt: text(row['turn_started_at']) as Timestamp | null,
    backgroundJobs: int(row['background_jobs']),
    backgroundTasks: parseBackgroundTasks(row['background_tasks']),
    waitingPrompts: int(row['waiting_prompts']),
    lastActivityAt: text(row['last_activity_at']) as Timestamp | null,
    usage: {
      inputTokens: int(row['input_tokens']),
      outputTokens: int(row['output_tokens']),
      cacheReadTokens: int(row['cache_read_tokens']),
      cacheWriteTokens: int(row['cache_write_tokens']),
      costUsd: int(row['cost_usd']),
    },
    context: usedTokens === null || maxTokens === null ? null : { usedTokens, maxTokens },
    handoff:
      handoffStart === null
        ? null
        : {
            turnStartedAt: handoffStart as Timestamp,
            afterActivityAt: text(row['handoff_after_activity_at']) as Timestamp | null,
            manual: text(row['handoff_manual_turn_started_at']) === handoffStart,
          },
  };
};

const markOf = (row: Record<string, unknown>): AgentMark | null => {
  const kind = MARK_KINDS.find((k) => k === row['kind']);
  const id = text(row['id']);
  const agentId = text(row['agent_id']);
  const createdAt = text(row['created_at']);
  if (!kind || id === null || agentId === null || createdAt === null) return null;
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text(row['data']) ?? '{}');
    if (parsed !== null && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  return {
    id: id as EntryId,
    agentId: agentId as AgentId,
    seq: int(row['seq']),
    kind,
    sessionOrdinal: nullableInt(row['session_ordinal']),
    afterEntryId: text(row['after_entry_id']) as EntryId | null,
    claudeUuid: text(row['claude_uuid']),
    blockIndex: nullableInt(row['block_index']),
    data,
    createdAt: createdAt as Timestamp,
  };
};

/** The agent an op is about, by table; null for a row without one. */
const agentOf = (op: OutboxOp): AgentId | null => {
  const id = op.tbl === 'agents' ? op.key : text(op.row?.['agent_id']);
  return id === null ? null : (id as AgentId);
};

/** A stored `Agent.freshStart` as JSON text; null for none or one that doesn't parse. */
const freshStartOf = (v: unknown): AgentFreshStart | null => {
  if (typeof v !== 'string') return null;
  try {
    const parsed = AgentFreshStart.safeParse(JSON.parse(v));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

const KNOWN: Record<string, readonly string[]> = {
  agents: ['runtime', 'title', 'fresh_start'],
  agent_marks: ['insert', 'update'],
  agent_sessions: ['insert', 'update'],
  agent_entries: ['delete'],
  worker_exited: ['exit'],
  task_signal: ['signal'],
};

export const makeMachineOutboxUseCases = ({ repos, tx, clock, events }: CoreDeps) => {
  const applyOne = async (
    r: Repositories,
    op: OutboxOp,
    agentId: AgentId,
    retitled: Task[],
    freshStarts: Set<AgentId>,
  ): Promise<boolean> => {
    const row = op.row;
    if (!row) return false;
    switch (op.tbl) {
      case 'agents': {
        if (op.op === 'title') {
          const title = text(row['title']);
          if (title === null) return false;
          const agent = await r.agents.setTitleIfDefault(agentId, title, clock.now());
          if (agent?.taskId) {
            const task = await r.tasks.setTitleIfDefault(agent.taskId, title, clock.now());
            if (task) retitled.push(task);
          }
          return true;
        }
        if (op.op === 'fresh_start') {
          const cleared = freshStartOf(row['cleared']);
          if (cleared === null) return false;
          const agent = await r.agents.findById(agentId);
          // The owner or the automatic account may have moved the chat again since. A dropped
          // handoff (`handOff` only) is the same move.
          if (agent?.freshStart?.from === cleared.from) {
            await r.agents.setFreshStart(agentId, null, clock.now());
            freshStarts.add(agentId);
          }
          return true;
        }
        const fields = runtimeOf(row);
        if (!fields) return false;
        await r.agents.updateRuntime(
          agentId,
          fields,
          (text(row['updated_at']) as Timestamp | null) ?? clock.now(),
        );
        return true;
      }
      case 'agent_marks': {
        const mark = markOf(row);
        if (!mark) return false;
        await r.marks.putReplica(mark);
        return true;
      }
      case 'agent_sessions': {
        const claudeSessionId = text(row['claude_session_id']);
        const createdAt = text(row['created_at']);
        if (claudeSessionId === null || createdAt === null) return false;
        await r.sessions.putReplica({
          agentId,
          ordinal: int(row['ordinal']),
          claudeSessionId,
          configDir: text(row['config_dir']),
          createdAt: createdAt as Timestamp,
        });
        return true;
      }
      case 'worker_exited':
        return true;
      case 'task_signal':
        return WorkerTaskSignal.safeParse(row['signal']).success;
      default: {
        const id = text(row['id']);
        if (id === null) return false;
        await r.legacyEntries.deleteByIds([id as EntryId]);
        return true;
      }
    }
  };

  return {
    /** The last seq applied from the machine. */
    appliedSeq: (machineId: MachineId): Promise<number> =>
      repos.machineOutbox.appliedSeq(machineId),

    /**
     * Applies a machine's ops, in order, in one transaction with the cursor. Ops at or below the
     * cursor are skipped, so a replay changes nothing. An op for an agent whose project is not on
     * `machineId` is refused: dropped, with the cursor moving past it. An op this release does not
     * know stops apply there, so order is kept.
     */
    apply: async (
      machineId: MachineId,
      ops: readonly OutboxOp[],
      options: ApplyOptions = {},
    ): Promise<ApplyResult> => {
      const changed = new Map<AgentId, number>();
      const retitled: Task[] = [];
      // Config the hub holds, which a live stream's upsert does not carry.
      const freshStarts = new Set<AgentId>();
      const after: (
        | { exit: { agentId: AgentId; denied: string[] } }
        | { signal: { agentId: AgentId; signal: WorkerTaskSignal } }
      )[] = [];
      const result = await tx.run(async (r): Promise<ApplyResult> => {
        const cursor = await r.machineOutbox.appliedSeq(machineId);
        const fresh = ops.filter((op) => op.seq > cursor).sort((a, b) => a.seq - b.seq);
        const owners = await r.agents.machineOf([
          ...new Set(fresh.flatMap((op) => agentOf(op) ?? [])),
        ]);
        changed.clear();
        retitled.length = 0;
        freshStarts.clear();
        after.length = 0;
        let appliedSeq = cursor;
        let applied = 0;
        let refused = 0;
        let stoppedAt: number | null = null;
        for (const op of fresh) {
          if (!KNOWN[op.tbl]?.includes(op.op)) {
            stoppedAt = op.seq;
            break;
          }
          const agentId = agentOf(op);
          if (agentId === null || owners.get(agentId) !== machineId) {
            refused += 1;
          } else if (await applyOne(r, op, agentId, retitled, freshStarts)) {
            applied += 1;
            if (op.tbl === 'task_signal') {
              const signal = WorkerTaskSignal.parse(op.row?.['signal']);
              after.push({ signal: { agentId, signal } });
            } else {
              changed.set(agentId, op.seq);
            }
            if (op.tbl === 'worker_exited') {
              const denied = op.row?.['denied'];
              after.push({
                exit: {
                  agentId,
                  denied: Array.isArray(denied) ? denied.filter((d) => typeof d === 'string') : [],
                },
              });
            }
          } else {
            refused += 1;
          }
          appliedSeq = op.seq;
        }
        if (appliedSeq !== cursor) await r.machineOutbox.setAppliedSeq(machineId, appliedSeq);
        return { appliedSeq, applied, refused, stoppedAt };
      });
      for (const task of retitled) events.publish(task.projectId, { type: 'task.upserted', task });
      // One upsert per agent, from the hub row, in the order of each agent's last op.
      const agentIds = [...changed.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
      for (const id of agentIds) {
        if (options.hasLiveStream?.(id) && !freshStarts.has(id)) continue;
        const agent = await repos.agents.findById(id);
        if (agent) events.publish(agent.projectId, { type: 'agent.upserted', agent });
      }
      for (const item of after) {
        if ('exit' in item) await options.workerExited?.(item.exit.agentId, item.exit.denied);
        else await options.taskSignal?.(item.signal.agentId, item.signal.signal);
      }
      return result;
    },
  };
};
