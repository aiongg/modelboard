import {
  ACTIVE_AGENT_MS,
  accountRefOf,
  DEFAULT_AGENT_TITLE,
  forkTitle,
  isOwnerTyped,
  newTaskEventId,
  overHandoffLimit,
  OWNER_QUOTE_ANSWERED_MAX,
  OWNER_QUOTE_TEXT_MAX,
  PEER_REPLY_MAX,
  pickupTitle,
  sameAccount,
  TASK_FEED_CHATS_MAX,
  taskKey,
} from '@modelboard/shared';
import type {
  AccountRef,
  ActiveAgent,
  Agent,
  AgentId,
  AgentPendingPickup,
  BoardSlot,
  ChatActivity,
  CreateAgentInput,
  ForkAgentInput,
  PeerAgent,
  PeerAgentDetail,
  PickupSnapshot,
  PickUpAgentInput,
  ProjectEvent,
  MachineId,
  OwnerQuote,
  Settings,
  Task,
  TaskEvent,
  Timestamp,
  UpdateAgentPatch,
  Project,
  ProjectId,
} from '@modelboard/shared';
import { buildAgent, changesRuntimeConfig } from '../domain/agent.ts';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { AccountDirectory } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';
import { buildForkNote, buildPickupContext } from './pickup.ts';
import { buildRestoreContext } from './restore.ts';
import type { RanOut } from './restore.ts';
import { continuationOf, taskPacket } from './task-sessions.ts';

type NewAgentFields = Pick<Agent, 'title' | 'model' | 'effort' | 'account' | 'parentAgentId'>;

const summary = ({ agentId, itemId, title, fork }: PickupSnapshot): AgentPendingPickup => ({
  agentId,
  itemId,
  title,
  fork,
});

/** How many recent messages and replies of a chat `ownerQuoteFor` looks through. */
const OWNER_QUOTE_SCAN = 200;

/** Text compared without case or spacing differences. */
const comparable = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

const peerAgent = (
  agent: Agent,
  project: Project | undefined,
  task: Task | undefined,
): PeerAgent => ({
  id: agent.id,
  title: agent.title,
  status: agent.status,
  projectId: agent.projectId,
  folder: project?.path ?? '',
  lastActivityAt: agent.lastActivityAt,
  task: task ? { key: taskKey(project?.taskKey ?? '?', task), title: task.title } : null,
});

/**
 * The account a paired machine's new chats take while the automatic account is on
 * (`Settings.machineAccounts`); undefined when it is off or the machine has none yet.
 */
export const machineAutoAccount = (
  settings: Settings,
  machineId: MachineId,
): AccountRef | undefined =>
  settings.autoAccount ? settings.machineAccounts[machineId] : undefined;

/**
 * The account a new agent in `project` gets when none is asked for: the settings' default, else
 * the active one; null when neither is known. A project on a paired machine gets that machine's
 * automatic account (`machineAutoAccount`), else none: the machine runs it on its active account.
 */
export const resolveDefaultAccount = async (
  settings: Settings,
  accounts: AccountDirectory,
  project: Pick<Project, 'machineId'>,
): Promise<AccountRef | null> => {
  if (project.machineId !== null) return machineAutoAccount(settings, project.machineId) ?? null;
  if (settings.defaultAccount !== null) return settings.defaultAccount;
  const active = (await accounts.list()).find((a) => a.active);
  return active === undefined ? null : accountRefOf(active);
};

export const makeAgentUseCases = ({
  repos,
  tx,
  clock,
  events,
  boardEvents,
  accounts,
  transcripts,
}: CoreDeps) => {
  /**
   * Closes (a time) or reopens (null) a chat and publishes it; a closed chat also leaves the
   * board. Writes nothing when the chat already is so. A close requested before the chat last
   * changed (a reopen by a message) is stale and does nothing.
   */
  /**
   * A close is skipped as stale only when the chat changed this long after the owner asked: the
   * request carries the device's clock, which may run behind the server's.
   */
  const CLOSE_CLOCK_SKEW_MS = 60_000;
  const setClosed = async (
    id: AgentId,
    closing: boolean,
    requestedAt?: Timestamp,
  ): Promise<Agent> => {
    const { agent, changed, slots } = await tx.run(async (r) => {
      const existing = await r.agents.findById(id);
      if (!existing) throw new NotFoundError('agent', id);
      if (
        closing &&
        existing.closedAt === null &&
        requestedAt !== undefined &&
        Date.parse(existing.updatedAt) > Date.parse(requestedAt) + CLOSE_CLOCK_SKEW_MS
      ) {
        return { agent: existing, changed: false, slots: null };
      }
      let slots: BoardSlot[] | null = null;
      if (closing) {
        const removed = await r.boardSlots.remove([{ kind: 'chat', id }]);
        if (removed > 0) slots = await r.boardSlots.list();
      }
      if ((existing.closedAt !== null) === closing)
        return { agent: existing, changed: false, slots };
      const now = clock.now();
      const closedAt = closing ? now : null;
      await r.agents.setClosed(id, closedAt, now);
      return { agent: { ...existing, closedAt, updatedAt: now }, changed: true, slots };
    });
    if (changed) events.publish(agent.projectId, { type: 'agent.upserted', agent });
    if (slots) boardEvents.publishBoard({ type: 'board.slots', slots });
    return agent;
  };

  /** Inserts the agent unless it exists; publishes it when inserted. */
  const insertAgent = async (
    projectId: ProjectId,
    agentId: AgentId,
    fields: NewAgentFields,
    pendingPickup: PickupSnapshot | null = null,
  ): Promise<{ agent: Agent; created: boolean }> => {
    const result = await tx.run(async (r) => {
      const [existing, project] = await Promise.all([
        r.agents.findById(agentId),
        r.projects.findById(projectId),
      ]);
      if (existing) {
        if (existing.projectId !== projectId) {
          throw new ConflictError('agent', agentId, 'id already used in another project');
        }
        return { agent: existing, created: false };
      }
      if (!project) throw new NotFoundError('project', projectId);
      const agent: Agent = {
        ...buildAgent({ id: agentId, projectId, ...fields }, clock.now()),
        pendingPickup: pendingPickup && summary(pendingPickup),
      };
      await r.agents.insert(agent, pendingPickup);
      return { agent, created: true };
    });
    if (result.created) {
      events.publish(projectId, { type: 'agent.upserted', agent: result.agent });
    }
    return result;
  };

  /**
   * The old chat as it is now, with a context built from its transcript. A session of a task
   * puts the task packet first, which the task's next session receives as after a handoff.
   * `ranOut`: the chat ran out of context, and the context says so.
   */
  const snapshotOf = async (from: Agent, ranOut?: RanOut): Promise<PickupSnapshot> => {
    const [digest, task] = await Promise.all([
      buildPickupContext(transcripts, from),
      from.taskId === null ? undefined : repos.tasks.findById(from.taskId),
    ]);
    const packet = task ? await taskPacket(repos, task.id, true, null, undefined, from.id) : null;
    const { firstRequest } = digest;
    if (ranOut) {
      const context = await buildRestoreContext(repos, transcripts, from, ranOut);
      const { id: agentId, title } = from;
      return { agentId, itemId: null, title, context, firstRequest, fork: false, ranOut: true };
    }
    const context = packet === null ? digest.context : `${packet}\n\n${digest.context}`;
    return {
      agentId: from.id,
      itemId: null,
      title: from.title,
      context,
      firstRequest,
      fork: false,
    };
  };

  /**
   * What the first message of `agent` carries: the pickup stored when it was made, or one built
   * anew when the old chat had a turn since. An old chat that is gone leaves the stored one.
   */
  const currentPickup = async (agent: Agent, stored: PickupSnapshot): Promise<PickupSnapshot> => {
    // A fork's note says where the fork was made; the original's later turns are not in it.
    if (stored.fork || stored.ranOut) return stored;
    const from = await repos.agents.findById(stored.agentId);
    if (!from) return stored;
    const since = (at: Timestamp | null) => at !== null && at > agent.createdAt;
    return since(from.lastActivityAt) || since(from.turnStartedAt) ? snapshotOf(from) : stored;
  };

  /** Stores the pickup the agent waits on, or clears it, and publishes the agent. */
  const setPendingPickup = async (
    id: AgentId,
    pickup: PickupSnapshot | null,
    when: (current: PickupSnapshot | null) => boolean,
  ): Promise<{ agent: Agent; previous: PickupSnapshot | null } | null> => {
    const result = await tx.run(async (r) => {
      const [agent, previous] = await Promise.all([
        r.agents.findById(id),
        r.agents.findPendingPickup(id),
      ]);
      if (!agent) throw new NotFoundError('agent', id);
      if (!when(previous)) return null;
      const now = clock.now();
      await r.agents.setPendingPickup(id, pickup, now);
      const updated = { ...agent, pendingPickup: pickup && summary(pickup), updatedAt: now };
      return { agent: updated, previous };
    });
    if (result) {
      events.publish(result.agent.projectId, { type: 'agent.upserted', agent: result.agent });
    }
    return result;
  };

  return {
    getAgent: async (id: AgentId): Promise<Agent> => {
      const agent = await repos.agents.findById(id);
      if (!agent) throw new NotFoundError('agent', id);
      return agent;
    },

    /** Creates a chat. Idempotent on agentId: a repeat returns the stored agent. */
    createAgent: async (
      projectId: ProjectId,
      input: CreateAgentInput,
    ): Promise<{ agent: Agent; created: boolean }> => {
      const [settings, project] = await Promise.all([
        repos.settings.get(),
        repos.projects.findById(projectId),
      ]);
      return insertAgent(projectId, input.agentId, {
        title: input.title ?? DEFAULT_AGENT_TITLE,
        model: input.model ?? settings.defaultModel,
        effort: input.effort ?? settings.defaultEffort,
        account:
          input.account ??
          (await resolveDefaultAccount(settings, accounts, project ?? { machineId: null })),
        parentAgentId: null,
      });
    },

    /**
     * Opens a new chat to pick up from `fromId`: an agent with the same model, effort and account.
     * The chat waits on the pickup, with the old chat's context as it is now, until `takePickup`.
     * A session of a task continues as after a handoff: the new chat is the task's next session,
     * with the same role, and the old one is closed. A repeat (same agentId) succeeds, also after
     * the new chat's first message went, and changes nothing.
     *
     * `pickup` is the context to send now with the message of an earlier release's client
     * (`input.messageId`), which then does not wait; built anew on a repeat.
     *
     * `ranOut`: the host continues a chat that ran out of context (`buildRestoreContext`).
     */
    pickUp: async (
      fromId: AgentId,
      input: PickUpAgentInput,
      ranOut?: RanOut,
    ): Promise<{ agent: Agent; created: boolean; pickup: PickupSnapshot | null }> => {
      const [from, existing] = await Promise.all([
        repos.agents.findById(fromId),
        repos.agents.findById(input.agentId),
      ]);
      if (!from) throw new NotFoundError('agent', fromId);
      const sendsNow = input.messageId !== undefined;
      if (existing?.parentAgentId === from.id && existing.projectId === from.projectId) {
        const pickup = sendsNow ? await snapshotOf(from) : null;
        return { agent: existing, created: false, pickup };
      }
      if (existing) throw new ConflictError('agent', input.agentId, 'id already used');
      // Built before anything is stored, so a failure here leaves no empty chat behind.
      const pickup = await snapshotOf(from, ranOut);
      const fields: NewAgentFields = {
        title: pickupTitle(from),
        model: from.model,
        effort: from.effort,
        account: from.account,
        parentAgentId: from.id,
      };
      if (from.taskId === null) {
        const created = await insertAgent(
          from.projectId,
          input.agentId,
          fields,
          sendsNow ? null : pickup,
        );
        return { ...created, pickup: sendsNow ? pickup : null };
      }
      const taskId = from.taskId;
      const result = await tx.run(async (r) => {
        const [again, current, project] = await Promise.all([
          r.agents.findById(input.agentId),
          r.agents.findById(from.id),
          r.projects.findById(from.projectId),
        ]);
        if (again) {
          if (again.parentAgentId === from.id && again.projectId === from.projectId) {
            return { agent: again, created: false, out: [] };
          }
          throw new ConflictError('agent', input.agentId, 'id already used');
        }
        if (!current) throw new NotFoundError('agent', from.id);
        if (!project) throw new NotFoundError('project', from.projectId);
        const now = clock.now();
        const out: ProjectEvent[] = [];
        // The task keeps one live session, as after a handoff: the old chat is done.
        if (current.closedAt === null) {
          await r.agents.setClosed(current.id, now, now);
          out.push({
            type: 'agent.upserted',
            agent: { ...current, closedAt: now, updatedAt: now },
          });
        }
        const agent: Agent = {
          ...buildAgent(
            { id: input.agentId, projectId: from.projectId, ...fields, taskId, role: from.role },
            now,
          ),
          pendingPickup: sendsNow ? null : summary(pickup),
        };
        await r.agents.insert(agent, sendsNow ? null : pickup);
        const event: TaskEvent = {
          id: newTaskEventId(),
          taskId,
          at: now,
          actor: 'owner',
          type: 'session_started',
          payload: { sessionId: agent.id, role: agent.role, handoffFrom: from.id },
        };
        await r.taskEvents.insert(event);
        out.push({ type: 'agent.upserted', agent }, { type: 'task.event', event });
        return { agent, created: true, out };
      });
      for (const event of result.out) events.publish(from.projectId, event);
      return {
        agent: result.agent,
        created: result.created,
        pickup: sendsNow ? pickup : null,
      };
    },

    /**
     * Opens chat `input.agentId` as a fork of `fromId` made before the owner's message
     * `input.entryId`: in the same project and task (a task's new session), with the same role,
     * model, effort and account. It waits on a pickup holding the fork's note. The agent host
     * puts the conversation in place (`forkTranscript`). A repeat returns the stored chat.
     */
    forkAgent: async (
      fromId: AgentId,
      input: ForkAgentInput,
    ): Promise<{ agent: Agent; created: boolean }> => {
      const [from, existing] = await Promise.all([
        repos.agents.findById(fromId),
        repos.agents.findById(input.agentId),
      ]);
      if (!from) throw new NotFoundError('agent', fromId);
      const isRepeat = (agent: Agent): boolean =>
        agent.forkedFrom?.agentId === from.id && agent.forkedFrom.entryId === input.entryId;
      if (existing) {
        if (isRepeat(existing)) return { agent: existing, created: false };
        throw new ConflictError('agent', input.agentId, 'id already used');
      }
      const entry = await transcripts.findEntry(from.id, input.entryId);
      if (entry?.kind !== 'user_message' || entry.source !== 'user') {
        throw new InvalidInputError(
          `Entry ${input.entryId} is not a message the owner sent in chat ${from.id}`,
        );
      }
      const result = await tx.run(async (r) => {
        const [again, project] = await Promise.all([
          r.agents.findById(input.agentId),
          r.projects.findById(from.projectId),
        ]);
        if (again) {
          if (isRepeat(again)) return { agent: again, created: false, out: [] };
          throw new ConflictError('agent', input.agentId, 'id already used');
        }
        if (!project) throw new NotFoundError('project', from.projectId);
        const now = clock.now();
        const pickup: PickupSnapshot = {
          agentId: from.id,
          itemId: null,
          title: from.title,
          context: buildForkNote(from, entry.createdAt),
          firstRequest: null,
          fork: true,
        };
        const built = buildAgent(
          {
            id: input.agentId,
            projectId: from.projectId,
            title: forkTitle(from.title),
            model: from.model,
            effort: from.effort,
            account: from.account,
            parentAgentId: from.id,
            taskId: from.taskId,
            role: from.role,
          },
          now,
        );
        const agent: Agent = {
          ...built,
          forkedFrom: {
            agentId: from.id,
            entryId: input.entryId,
            title: from.title,
            at: entry.createdAt,
          },
          pendingPickup: summary(pickup),
        };
        await r.agents.insert(agent, pickup);
        const out: ProjectEvent[] = [{ type: 'agent.upserted', agent }];
        if (agent.taskId !== null) {
          // As for any new session, so the task's views show it.
          const event: TaskEvent = {
            id: newTaskEventId(),
            taskId: agent.taskId,
            at: now,
            actor: 'owner',
            type: 'session_started',
            payload: { sessionId: agent.id, role: agent.role },
          };
          await r.taskEvents.insert(event);
          out.push({ type: 'task.event', event });
        }
        return { agent, created: true, out };
      });
      for (const event of result.out) events.publish(from.projectId, event);
      return { agent: result.agent, created: result.created };
    },

    /**
     * Takes the pickup the agent waits on, for the message that starts it; null when it waits on
     * none. Taken before the message goes, so two messages never both carry it: if sending
     * fails, the caller gives `stored` back with `restorePickup`.
     */
    takePickup: async (
      id: AgentId,
    ): Promise<{ pickup: PickupSnapshot; stored: PickupSnapshot } | null> => {
      const taken = await setPendingPickup(id, null, (current) => current !== null);
      const stored = taken?.previous;
      if (!taken || !stored) return null;
      try {
        return { pickup: await currentPickup(taken.agent, stored), stored };
      } catch (err) {
        await setPendingPickup(id, stored, (current) => current === null);
        throw err;
      }
    },

    /** Gives back a pickup whose message could not be sent, so the chat waits on it again. */
    restorePickup: async (id: AgentId, stored: PickupSnapshot): Promise<void> => {
      await setPendingPickup(id, stored, (current) => current === null);
    },

    /**
     * `runtimeConfigChanged`: the agent host must reload the agent (model, effort or account).
     * `before`: the row as it was.
     */
    updateAgent: async (
      id: AgentId,
      patch: UpdateAgentPatch,
    ): Promise<{ agent: Agent; before: Agent; runtimeConfigChanged: boolean }> => {
      // Read before the transaction: it runs `claude-account`.
      const list = patch.account === undefined ? [] : await accounts.list().catch(() => []);
      const result = await tx.run(async (r) => {
        const existing = await r.agents.findById(id);
        if (!existing) throw new NotFoundError('agent', id);
        const project = await r.projects.findById(existing.projectId);
        const fields = {
          title: patch.title ?? existing.title,
          model: patch.model ?? existing.model,
          effort: patch.effort ?? existing.effort,
          account: patch.account === undefined ? existing.account : patch.account,
        };
        const now = clock.now();
        await r.agents.updateConfig(id, fields, now);
        // Back on the account its conversation ran on, a chat moved by a switch resumes it.
        // This computer's accounts tell a name and an email of one login apart; a machine's
        // chats compare references only.
        const back =
          patch.account !== undefined &&
          existing.freshStart !== null &&
          sameAccount(
            (project?.machineId ?? null) === null ? list : [],
            existing.freshStart.from,
            patch.account,
          );
        if (back) await r.agents.setFreshStart(id, null, now);
        const freshStart = back ? null : existing.freshStart;
        return {
          agent: { ...existing, ...fields, freshStart, updatedAt: now },
          before: existing,
          runtimeConfigChanged: changesRuntimeConfig(existing, fields),
        };
      });
      events.publish(result.agent.projectId, { type: 'agent.upserted', agent: result.agent });
      return result;
    },

    /**
     * The owner is done with the chat: it leaves the chat lists, activity, peers, automatic
     * handoffs and the board. A chat of a task stays one of its chats, listed as closed, and the
     * task stays open. Retry-safe. The caller stops its agent.
     */
    closeChat: (id: AgentId, requestedAt?: Timestamp): Promise<Agent> =>
      setClosed(id, true, requestedAt),

    /** Brings a closed chat back; a message to a closed chat does this first. Retry-safe. */
    reopenChat: (id: AgentId): Promise<Agent> => setClosed(id, false),

    /**
     * The chat as a message to it finds it: open, brought back if it was closed. One closed at
     * its context limit stays closed once its task went on in another chat, where the agent
     * host sends the message.
     */
    openForMessage: async (id: AgentId): Promise<Agent> => {
      const agent = await repos.agents.findById(id);
      if (!agent) throw new NotFoundError('agent', id);
      if (agent.closedAt === null) return agent;
      if (agent.taskId !== null && overHandoffLimit(agent)) {
        const next = continuationOf(await repos.agents.listByTasks([agent.taskId]), id);
        if (next?.closedAt === null) return agent;
      }
      return setClosed(id, false);
    },

    /** The newest open chats and the sessions of open tasks, as agents on other machines see them. */
    listForPeers: async (): Promise<PeerAgent[]> => {
      const [chats, tasks, projects] = await Promise.all([
        repos.agents.listChats(TASK_FEED_CHATS_MAX),
        repos.tasks.listOpen(),
        repos.projects.list(),
      ]);
      const sessions = await repos.agents.listByTasks(tasks.map((t) => t.id));
      const byId = new Map(projects.map((w) => [w.id, w]));
      const taskById = new Map(tasks.map((t) => [t.id, t]));
      return [...sessions, ...chats].map((agent) =>
        peerAgent(
          agent,
          byId.get(agent.projectId),
          agent.taskId === null ? undefined : taskById.get(agent.taskId),
        ),
      );
    },

    /** An agent's status and last reply, as another agent reads them. */
    readForPeer: async (id: AgentId): Promise<PeerAgentDetail> => {
      const agent = await repos.agents.findById(id);
      // A closed chat is out of other agents' reach, as if it were gone; a task's earlier
      // sessions stay readable, since packets and messages name them.
      if (!agent || (agent.closedAt !== null && agent.taskId === null)) {
        throw new NotFoundError('agent', id);
      }
      const [project, task, replies] = await Promise.all([
        repos.projects.findById(agent.projectId),
        agent.taskId === null ? undefined : repos.tasks.findById(agent.taskId),
        transcripts.listRecent(id, 1, ['assistant_text']),
      ]);
      const reply = replies[0];
      return {
        ...peerAgent(agent, project, task),
        lastReply: reply?.kind === 'assistant_text' ? reply.text.slice(0, PEER_REPLY_MAX) : null,
      };
    },

    /**
     * The newest message the owner typed in chat `id` (`isOwnerTyped`), or the newest whose text
     * contains `contains`, with the agent's last reply before it: what `owner_quote_send`
     * relays. Refuses when the recent messages hold none.
     */
    ownerQuoteFor: async (id: AgentId, contains?: string): Promise<OwnerQuote> => {
      const agent = await repos.agents.findById(id);
      if (!agent) throw new NotFoundError('agent', id);
      const [entries, task, project] = await Promise.all([
        transcripts.listRecent(id, OWNER_QUOTE_SCAN, ['user_message', 'assistant_text']),
        agent.taskId === null ? undefined : repos.tasks.findById(agent.taskId),
        repos.projects.findById(agent.projectId),
      ]);
      const wanted = contains === undefined ? '' : comparable(contains);
      const at = entries.findLastIndex(
        (e) => isOwnerTyped(e) && comparable(e.text).includes(wanted),
      );
      const entry = entries[at];
      if (entry === undefined || !isOwnerTyped(entry)) {
        throw new InvalidInputError(
          wanted === ''
            ? 'Your chat has no recent message the owner typed. Only the owner’s own messages ' +
                'in your chat can be relayed, not messages from agents, task packets or ' +
                'automatic messages.'
            : 'None of the owner’s recent messages in your chat contains that text. Pass a ' +
                'part of the message exactly as the owner wrote it, or leave it out for their ' +
                'latest message.',
        );
      }
      const reply = entries
        .slice(0, at)
        .findLast((e) => e.kind === 'assistant_text' && e.text.trim() !== '');
      const answered = reply?.kind === 'assistant_text' ? reply.text.trim() : null;
      return {
        entryId: entry.id,
        agentId: id,
        text: entry.text.slice(0, OWNER_QUOTE_TEXT_MAX),
        cut: entry.text.length > OWNER_QUOTE_TEXT_MAX,
        at: entry.createdAt,
        chatTitle: agent.title.slice(0, 200),
        task: task
          ? { key: taskKey(project?.taskKey ?? '?', task), title: task.title.slice(0, 200) }
          : null,
        answered:
          answered === null || answered.length <= OWNER_QUOTE_ANSWERED_MAX
            ? answered
            : `…${answered.slice(-OWNER_QUOTE_ANSWERED_MAX)}`,
      };
    },

    /** The chats of every project whose activity the browser shows: see `listActivity`. */
    /** Agents at work or lately so; `live`: those whose process runs. */
    listActive: (live: readonly AgentId[]): Promise<ActiveAgent[]> =>
      repos.agents.listActive(
        live,
        new Date(Date.parse(clock.now()) - ACTIVE_AGENT_MS).toISOString() as Timestamp,
      ),

    listChatActivity: (): Promise<ChatActivity[]> => repos.agents.listActivity(TASK_FEED_CHATS_MAX),
  };
};

export type AgentUseCases = ReturnType<typeof makeAgentUseCases>;
