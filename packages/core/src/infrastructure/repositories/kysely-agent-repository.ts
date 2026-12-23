import type { KyselySearchRepository } from './kysely-search-repository.ts';
import {
  ActiveAgent,
  Agent,
  ChatActivity,
  DEFAULT_AGENT_TITLE,
  PickupSnapshot,
  taskPath,
} from '@modelboard/shared';
import type {
  AgentConfigFields,
  AgentContext,
  AgentFreshStart,
  AgentId,
  AgentRewind,
  AgentRuntimeFields,
  AgentStatus,
  MachineId,
  ModelId,
  TaskId,
  Timestamp,
  ProjectId,
} from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import { parseBackgroundTasks, parseRewinds } from '../../domain/agent.ts';
import type { AgentRepository, HandoffDue } from '../../domain/ports.ts';
import type { AgentsTable, Database } from '../db/schema.ts';

/** The handoff columns, for `Agent.parse`. */
const toHandoff = (
  row: Pick<
    Selectable<AgentsTable>,
    'handoff_turn_started_at' | 'handoff_after_activity_at' | 'handoff_manual_turn_started_at'
  >,
) =>
  row.handoff_turn_started_at === null
    ? null
    : {
        turnStartedAt: row.handoff_turn_started_at,
        afterActivityAt: row.handoff_after_activity_at,
        manual: row.handoff_manual_turn_started_at === row.handoff_turn_started_at,
      };

const toContext = (
  row: Pick<Selectable<AgentsTable>, 'context_used_tokens' | 'context_max_tokens'>,
) =>
  row.context_used_tokens === null || row.context_max_tokens === null
    ? null
    : { usedTokens: row.context_used_tokens, maxTokens: row.context_max_tokens };

const toFreshStart = (json: string | null): unknown =>
  json === null ? null : (JSON.parse(json) as unknown);

const toPickup = (json: string | null): PickupSnapshot | null =>
  json === null ? null : PickupSnapshot.parse(JSON.parse(json));

const toEntity = (row: Selectable<AgentsTable>): Agent => {
  const pickup = toPickup(row.pending_pickup);
  return Agent.parse({
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    role: row.role,
    title: row.title,
    model: row.model,
    effort: row.effort,
    account: row.account,
    parentAgentId: row.parent_agent_id,
    claudeSessionId: row.claude_session_id,
    status: row.status,
    turnStartedAt: row.turn_started_at,
    backgroundJobs: row.background_jobs,
    backgroundTasks: parseBackgroundTasks(row.background_tasks),
    waitingPrompts: row.waiting_prompts,
    lastActivityAt: row.last_activity_at,
    usage: {
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheReadTokens: row.cache_read_tokens,
      cacheWriteTokens: row.cache_write_tokens,
      costUsd: row.cost_usd,
    },
    context: toContext(row),
    handoff: toHandoff(row),
    pendingPickup: pickup && {
      agentId: pickup.agentId,
      itemId: pickup.itemId,
      title: pickup.title,
      fork: pickup.fork,
    },
    forkedFrom: row.forked_from === null ? null : (JSON.parse(row.forked_from) as unknown),
    rewinds: parseRewinds(row.rewinds),
    freshStart: toFreshStart(row.fresh_start),
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
};

const runtimeColumns = (f: AgentRuntimeFields) => ({
  claude_session_id: f.claudeSessionId,
  status: f.status,
  turn_started_at: f.turnStartedAt,
  background_jobs: f.backgroundJobs,
  background_tasks: f.backgroundTasks.length === 0 ? null : JSON.stringify(f.backgroundTasks),
  waiting_prompts: f.waitingPrompts,
  last_activity_at: f.lastActivityAt,
  input_tokens: f.usage.inputTokens,
  output_tokens: f.usage.outputTokens,
  cache_read_tokens: f.usage.cacheReadTokens,
  cache_write_tokens: f.usage.cacheWriteTokens,
  cost_usd: f.usage.costUsd,
  context_used_tokens: f.context?.usedTokens ?? null,
  context_max_tokens: f.context?.maxTokens ?? null,
  handoff_turn_started_at: f.handoff?.turnStartedAt ?? null,
  handoff_after_activity_at: f.handoff?.afterActivityAt ?? null,
  handoff_manual_turn_started_at: f.handoff?.manual ? f.handoff.turnStartedAt : null,
});

const configColumns = (f: AgentConfigFields) => ({
  title: f.title,
  model: f.model,
  effort: f.effort,
  account: f.account,
});

export class KyselyAgentRepository implements AgentRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly search?: KyselySearchRepository,
  ) {}

  async listByProject(projectId: ProjectId): Promise<Agent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('project_id', '=', projectId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async listByTasks(taskIds: readonly TaskId[]): Promise<Agent[]> {
    if (taskIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('task_id', 'in', taskIds)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: AgentId): Promise<Agent | undefined> {
    const row = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async listChats(limit: number): Promise<Agent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('task_id', 'is', null)
      .where('closed_at', 'is', null)
      .orderBy((eb) => eb.fn.coalesce('last_activity_at', 'created_at'), 'desc')
      .orderBy('id')
      .limit(limit)
      .execute();
    return rows.map(toEntity);
  }

  async listActivity(chatLimit: number): Promise<ChatActivity[]> {
    const rows = await this.db
      .selectFrom('agents')
      .select([
        'agents.id',
        'agents.project_id',
        'agents.title',
        'agents.status',
        'agents.turn_started_at',
        'agents.background_jobs',
        'agents.waiting_prompts',
        'agents.last_activity_at',
        'agents.handoff_turn_started_at',
        'agents.handoff_after_activity_at',
        'agents.handoff_manual_turn_started_at',
        'agents.created_at',
      ])
      .where((eb) =>
        eb.or([
          eb.and([
            eb(
              'agents.id',
              'in',
              eb
                .selectFrom('agents as chat')
                .select('chat.id')
                .where('chat.task_id', 'is', null)
                .where('chat.closed_at', 'is', null)
                .orderBy((o) => o.fn.coalesce('chat.last_activity_at', 'chat.created_at'), 'desc')
                .orderBy('chat.id')
                .limit(chatLimit),
            ),
            eb.or([
              eb('agents.status', '!=', 'idle'),
              eb('agents.background_jobs', '>', 0),
              eb('agents.last_activity_at', 'is not', null),
            ]),
          ]),
          eb('agents.status', '=', 'awaiting_permission'),
          eb('agents.waiting_prompts', '>', 0),
        ]),
      )
      .where('agents.closed_at', 'is', null)
      .orderBy('agents.created_at')
      .orderBy('agents.id')
      .execute();
    return rows.map((row) =>
      ChatActivity.parse({
        id: row.id,
        projectId: row.project_id,
        title: row.title,
        status: row.status,
        turnStartedAt: row.turn_started_at,
        backgroundJobs: row.background_jobs,
        waitingPrompts: row.waiting_prompts,
        lastActivityAt: row.last_activity_at,
        handoff: toHandoff(row),
        createdAt: row.created_at,
      }),
    );
  }

  async listActive(live: readonly AgentId[], activeAfter: Timestamp): Promise<ActiveAgent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .leftJoin('tasks', 'tasks.id', 'agents.task_id')
      .select([
        'agents.id',
        'agents.project_id',
        'agents.task_id',
        'agents.title',
        'agents.model',
        'agents.account',
        'agents.status',
        'agents.turn_started_at',
        'agents.background_jobs',
        'agents.waiting_prompts',
        'agents.last_activity_at',
        'agents.context_used_tokens',
        'agents.context_max_tokens',
        'agents.handoff_turn_started_at',
        'agents.handoff_after_activity_at',
        'agents.handoff_manual_turn_started_at',
        'agents.fresh_start',
        'agents.created_at',
        'tasks.title as task_title',
        'tasks.path as task_path',
        'tasks.number as task_number',
      ])
      .where('agents.closed_at', 'is', null)
      .where((eb) => eb.or([eb('agents.task_id', 'is', null), eb('tasks.lifecycle', '=', 'open')]))
      .where((eb) =>
        eb.or([
          ...(live.length > 0 ? [eb('agents.id', 'in', live)] : []),
          eb('agents.status', 'in', ['queued', 'running', 'awaiting_permission']),
          eb('agents.background_jobs', '>', 0),
          eb('agents.waiting_prompts', '>', 0),
          eb('agents.last_activity_at', '>', activeAfter),
        ]),
      )
      .orderBy('agents.created_at')
      .orderBy('agents.id')
      .execute();
    return rows.map((row) =>
      ActiveAgent.parse({
        id: row.id,
        projectId: row.project_id,
        title: row.title,
        model: row.model,
        account: row.account,
        status: row.status,
        turnStartedAt: row.turn_started_at,
        backgroundJobs: row.background_jobs,
        waitingPrompts: row.waiting_prompts,
        lastActivityAt: row.last_activity_at,
        context: toContext(row),
        handoff: toHandoff(row),
        freshStart: toFreshStart(row.fresh_start),
        createdAt: row.created_at,
        task:
          row.task_id === null
            ? null
            : {
                id: row.task_id,
                path: taskPath({ number: row.task_number ?? 0, path: row.task_path }),
                title: row.task_title,
              },
      }),
    );
  }

  async listInBackground(): Promise<Agent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('background_jobs', '>', 0)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async listWithWaitingPrompts(): Promise<Agent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('waiting_prompts', '>', 0)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async listByAccounts(refs: readonly string[]): Promise<Agent[]> {
    if (refs.length === 0) return [];
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where((eb) => eb.or([eb('account', 'in', refs), eb('fresh_start', 'is not', null)]))
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows
      .map(toEntity)
      .filter(
        (a) =>
          (a.account !== null && refs.includes(a.account)) ||
          (a.freshStart?.from != null && refs.includes(a.freshStart.from)),
      );
  }

  async listByStatus(statuses: readonly AgentStatus[]): Promise<Agent[]> {
    if (statuses.length === 0) return [];
    const rows = await this.db
      .selectFrom('agents')
      .selectAll()
      .where('status', 'in', statuses)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async listHandoffDue(due: HandoffDue): Promise<Agent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .selectAll('agents')
      .where((eb) =>
        eb.or([
          eb.and([eb('agents.task_id', 'is', null), eb('agents.closed_at', 'is', null)]),
          eb.and([
            eb.exists(
              eb
                .selectFrom('tasks')
                .select('tasks.id')
                .whereRef('tasks.id', '=', 'agents.task_id')
                .where('tasks.lifecycle', '=', 'open'),
            ),
            // An open chat of the task: one that handed off is closed.
            eb('agents.closed_at', 'is', null),
          ]),
        ]),
      )
      .where('agents.status', '=', 'idle')
      .where('agents.background_jobs', '=', 0)
      .where('agents.waiting_prompts', '=', 0)
      .where('agents.context_used_tokens', '>=', due.minContextTokens)
      // A chat moved to another account starts fresh rather than hand off.
      .where('agents.fresh_start', 'is', null)
      .where('agents.last_activity_at', '<=', due.endedBefore)
      .where('agents.last_activity_at', '>', due.endedAfter)
      .where((eb) =>
        eb.or([
          eb('agents.handoff_turn_started_at', 'is', null),
          eb('agents.turn_started_at', 'is', null),
          eb('agents.handoff_turn_started_at', '!=', eb.ref('agents.turn_started_at')),
        ]),
      )
      .orderBy('agents.last_activity_at')
      .execute();
    return rows.map(toEntity);
  }

  async insert(agent: Agent, pendingPickup: PickupSnapshot | null = null): Promise<void> {
    await this.db
      .insertInto('agents')
      .values({
        id: agent.id,
        project_id: agent.projectId,
        task_id: agent.taskId,
        role: agent.role,
        parent_agent_id: agent.parentAgentId,
        closed_at: agent.closedAt,
        created_at: agent.createdAt,
        updated_at: agent.updatedAt,
        pending_pickup: pendingPickup && JSON.stringify(pendingPickup),
        forked_from: agent.forkedFrom && JSON.stringify(agent.forkedFrom),
        rewinds: agent.rewinds.length === 0 ? null : JSON.stringify(agent.rewinds),
        fresh_start: agent.freshStart && JSON.stringify(agent.freshStart),
        ...configColumns(agent),
        ...runtimeColumns(agent),
      })
      .execute();
    await this.search?.reindexAgent(agent.id);
  }

  async findPendingPickup(id: AgentId): Promise<PickupSnapshot | null> {
    const row = await this.db
      .selectFrom('agents')
      .select('pending_pickup')
      .where('id', '=', id)
      .executeTakeFirst();
    return toPickup(row?.pending_pickup ?? null);
  }

  async setPendingPickup(
    id: AgentId,
    pickup: PickupSnapshot | null,
    updatedAt: Timestamp,
  ): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ pending_pickup: pickup && JSON.stringify(pickup), updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
  }

  async updateConfig(id: AgentId, fields: AgentConfigFields, updatedAt: Timestamp): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ ...configColumns(fields), updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
    await this.search?.reindexAgent(id);
  }

  async setTitleIfDefault(
    id: AgentId,
    title: string,
    updatedAt: Timestamp,
  ): Promise<Agent | undefined> {
    const row = await this.db
      .updateTable('agents')
      .set({ title, updated_at: updatedAt })
      .where('id', '=', id)
      .where('title', '=', DEFAULT_AGENT_TITLE)
      .returningAll()
      .executeTakeFirst();
    if (row) await this.search?.reindexAgent(id);
    return row && toEntity(row);
  }

  async setFreshStart(
    id: AgentId,
    freshStart: AgentFreshStart | null,
    updatedAt: Timestamp,
  ): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ fresh_start: freshStart && JSON.stringify(freshStart), updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
  }

  async listFreshHandoffDue(): Promise<Agent[]> {
    const rows = await this.db
      .selectFrom('agents')
      .selectAll('agents')
      .innerJoin('tasks', 'tasks.id', 'agents.task_id')
      .where('tasks.lifecycle', '=', 'open')
      .where('agents.closed_at', 'is', null)
      .where('agents.fresh_start', 'is not', null)
      .where('agents.status', '=', 'idle')
      .where('agents.background_jobs', '=', 0)
      .where('agents.waiting_prompts', '=', 0)
      .where('agents.claude_session_id', 'is not', null)
      .where((eb) =>
        eb.or([
          eb('agents.handoff_turn_started_at', 'is', null),
          eb('agents.turn_started_at', 'is', null),
          eb('agents.handoff_turn_started_at', '!=', eb.ref('agents.turn_started_at')),
        ]),
      )
      .orderBy('agents.last_activity_at')
      .orderBy('agents.id')
      .execute();
    return rows.map(toEntity).filter((a) => a.freshStart?.handOff === true);
  }

  async setClosed(id: AgentId, closedAt: Timestamp | null, updatedAt: Timestamp): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ closed_at: closedAt, updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
  }

  async setTask(
    id: AgentId,
    taskId: TaskId,
    role: string | null,
    updatedAt: Timestamp,
  ): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ task_id: taskId, role, updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
    await this.search?.reindexAgent(id);
  }

  async moveToTask(from: TaskId, to: TaskId, updatedAt: Timestamp): Promise<void> {
    // Sessions have no search document of their own: their task's holds them.
    await this.db
      .updateTable('agents')
      .set({ task_id: to, updated_at: updatedAt })
      .where('task_id', '=', from)
      .execute();
  }

  async machineOf(ids: readonly AgentId[]): Promise<Map<AgentId, MachineId | null>> {
    const found = new Map<AgentId, MachineId | null>();
    if (ids.length === 0) return found;
    const rows = await this.db
      .selectFrom('agents')
      .innerJoin('projects', 'projects.id', 'agents.project_id')
      .select(['agents.id as id', 'projects.machine_id as machine_id'])
      .where('agents.id', 'in', ids)
      .execute();
    for (const r of rows) found.set(r.id as AgentId, r.machine_id);
    return found;
  }

  async addRewind(id: AgentId, rewind: AgentRewind, updatedAt: Timestamp): Promise<void> {
    const row = await this.db
      .selectFrom('agents')
      .select('rewinds')
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) return;
    const rewinds = parseRewinds(row.rewinds);
    if (rewinds.some((r) => r.id === rewind.id)) return;
    await this.db
      .updateTable('agents')
      .set({ rewinds: JSON.stringify([...rewinds, rewind]), updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
  }

  async updateRuntime(
    id: AgentId,
    fields: AgentRuntimeFields,
    updatedAt: Timestamp,
  ): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ ...runtimeColumns(fields), updated_at: updatedAt })
      .where('id', '=', id)
      .execute();
  }

  async updateContext(id: AgentId, context: AgentContext): Promise<void> {
    await this.db
      .updateTable('agents')
      .set({ context_used_tokens: context.usedTokens, context_max_tokens: context.maxTokens })
      .where('id', '=', id)
      .execute();
  }

  async contextWindowOf(model: ModelId): Promise<number | undefined> {
    const row = await this.db
      .selectFrom('agents')
      .select('context_max_tokens')
      .where('model', '=', model)
      .where('context_max_tokens', '>', 0)
      // A first turn's own row may hold a guess (`ContextSampler`).
      .where('last_activity_at', 'is not', null)
      .orderBy('last_activity_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.context_max_tokens ?? undefined;
  }
}
