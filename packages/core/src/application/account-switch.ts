import { accountSwitchMove, isLoginEmail, quotaFull, resolveAccountRef } from '@modelboard/shared';
import type {
  Account,
  AccountRef,
  AccountSwitchMove,
  AccountSwitchPlan,
  Agent,
  MachineId,
  SwitchTaskAccountInput,
  Task,
  TaskId,
} from '@modelboard/shared';
import { InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import { readQuota } from './quota.ts';
import type { CoreDeps } from './deps.ts';

interface Move {
  agent: Agent;
  move: AccountSwitchMove;
}

/** A chat the switch changed, as stored before and after. */
export interface SwitchedAgent {
  before: Agent;
  agent: Agent;
}

/** The task and its sub-tasks at any depth. */
const subtree = async (r: Repositories, id: TaskId): Promise<{ root: Task; all: Task[] }> => {
  const root = await r.tasks.findById(id);
  if (!root) throw new NotFoundError('task', id);
  const seen = new Set<TaskId>([id]);
  const all = [root];
  let level: TaskId[] = [id];
  while (level.length > 0) {
    const children = (await r.tasks.listChildren(level)).filter((t) => !seen.has(t.id));
    for (const child of children) seen.add(child.id);
    all.push(...children);
    level = children.map((t) => t.id);
  }
  return { root, all };
};

/**
 * Gives the chat `target` as `move` says, keeping its earlier conversation's account in
 * `freshStart`; writes nothing for 'already' and 'other_machine'. The chat as stored after.
 */
export const applyAccountMove = async (
  r: Repositories,
  agent: Agent,
  move: AccountSwitchMove,
  target: AccountRef | null,
  now: Agent['updatedAt'],
): Promise<Agent> => {
  if (move === 'already' || move === 'other_machine') return agent;
  // The account the chat's conversation ran on, kept across switches until it restarts.
  const home = agent.freshStart === null ? agent.account : agent.freshStart.from;
  const freshStart = move === 'switch' ? null : { from: home, handOff: move === 'hand_off' };
  await r.agents.updateConfig(agent.id, { ...agent, account: target }, now);
  if (JSON.stringify(freshStart) !== JSON.stringify(agent.freshStart)) {
    await r.agents.setFreshStart(agent.id, freshStart, now);
  }
  return { ...agent, account: target, freshStart, updatedAt: now };
};

/** Whether `account` (null: the active one) is at or over `chatFullPercent` on either window. */
type AccountFull = (account: AccountRef | null) => boolean;

/** `list`: this computer's accounts; a machine's chats compare references only (`sameAccount`). */
const movesOf = async (
  r: Repositories,
  id: TaskId,
  target: AccountRef | null,
  handoffAboveTokens: number,
  homeFull: AccountFull,
  list: readonly Account[],
): Promise<{ moves: Move[]; machineId: MachineId | null }> => {
  const { root, all } = await subtree(r, id);
  const rootProject = root.projectId;
  const agents = (await r.agents.listByTasks(all.map((t) => t.id))).filter(
    (a) => a.closedAt === null,
  );
  const projectIds = [...new Set([rootProject, ...agents.map((a) => a.projectId)])];
  const projects = await Promise.all(projectIds.map((p) => r.projects.findById(p)));
  const machineOf = new Map(projects.flatMap((p) => (p ? [[p.id, p.machineId] as const] : [])));
  const machineId = machineOf.get(rootProject) ?? null;
  // The main chat: the root task's newest open chat. Only it may hand off.
  const main = agents
    .filter((a) => a.taskId === root.id)
    .reduce<Agent | null>((m, a) => (m === null || a.createdAt > m.createdAt ? a : m), null);
  const moves = agents.map((agent) => ({
    agent,
    move: accountSwitchMove(
      agent,
      target,
      handoffAboveTokens,
      (machineOf.get(agent.projectId) ?? null) === machineId,
      agent.id === main?.id,
      machineId === null ? list : [],
    ),
  }));
  // A handoff turn runs on the account the conversation ran on: never on a full one. A
  // machine's account names are its own, so only a login email is looked up here; the agent
  // host checks the rest before the handoff turn runs.
  for (const m of moves) {
    if (m.move !== 'hand_off') continue;
    const home = m.agent.freshStart === null ? m.agent.account : m.agent.freshStart.from;
    if ((machineId === null || (home !== null && isLoginEmail(home))) && homeFull(home)) {
      m.move = 'fresh';
    }
  }
  return { machineId, moves };
};

const planOf = (moves: readonly Move[]): AccountSwitchPlan => {
  const of = (move: AccountSwitchMove) =>
    moves.filter((m) => m.move === move).map((m) => m.agent.id);
  return {
    switch: of('switch'),
    fresh: of('fresh'),
    handOff: of('hand_off'),
    already: of('already'),
    otherMachine: of('other_machine'),
  };
};

/**
 * Moving a task's open chats, and those of its sub-tasks at any depth, to another account
 * (`SwitchTaskAccountInput`). Every moved chat gets the account at once, and nothing runs: a
 * chat with a small context resumes its conversation there from its next idle point; a larger
 * one gets `freshStart`, and its next turn starts a new conversation with a summary of this one.
 * The main chat, when large, hands off first: the agent host asks it while it is idle.
 */
export const makeAccountSwitch = ({
  repos,
  tx,
  clock,
  events,
  accounts,
  quota,
}: Pick<CoreDeps, 'repos' | 'tx' | 'clock' | 'events' | 'accounts' | 'quota'>) => {
  /** Read before any transaction: it reads the quota files. */
  const fullness = async (): Promise<AccountFull> => {
    const [{ quota: readings }, settings, list] = await Promise.all([
      readQuota(accounts, quota),
      repos.settings.get(),
      accounts.list(),
    ]);
    const active = list.find((a) => a.active)?.name ?? null;
    const now = Date.parse(clock.now());
    return (account) => {
      const name = account === null ? active : resolveAccountRef(list, account);
      const reading = readings.find((q) => q.account === name)?.reading ?? null;
      return quotaFull(reading, settings.chatFullPercent, now);
    };
  };

  /** This computer's accounts are known here; a machine's are checked by its own host. */
  const checkAccount = (
    machineId: MachineId | null,
    target: AccountRef | null,
    list: readonly Account[],
  ): void => {
    if (target === null || machineId !== null) return;
    if (resolveAccountRef(list, target) === null) {
      throw new InvalidInputError(`There is no account ${target} on this computer`);
    }
  };

  return {
    /** What `switchAccount` would do; writes nothing. */
    planAccountSwitch: async (
      id: TaskId,
      target: AccountRef | null,
      handoffAboveTokens: number,
    ): Promise<AccountSwitchPlan> => {
      const [homeFull, list] = await Promise.all([fullness(), accounts.list()]);
      const { moves, machineId } = await movesOf(
        repos,
        id,
        target,
        handoffAboveTokens,
        homeFull,
        list,
      );
      checkAccount(machineId, target, list);
      return planOf(moves);
    },

    /** Retry-safe: a repeat finds the chats moved and changes nothing. */
    switchAccount: async (
      id: TaskId,
      input: SwitchTaskAccountInput,
    ): Promise<{ plan: AccountSwitchPlan; changed: SwitchedAgent[] }> => {
      const target = input.account;
      const [homeFull, list] = await Promise.all([fullness(), accounts.list()]);
      const result = await tx.run(async (r) => {
        const { moves, machineId } = await movesOf(
          r,
          id,
          target,
          input.handoffAboveTokens,
          homeFull,
          list,
        );
        checkAccount(machineId, target, list);
        const now = clock.now();
        const changed: SwitchedAgent[] = [];
        for (const { agent, move } of moves) {
          if (move === 'already' || move === 'other_machine') continue;
          changed.push({
            before: agent,
            agent: await applyAccountMove(r, agent, move, target, now),
          });
        }
        return { plan: planOf(moves), changed };
      });
      for (const { agent } of result.changed) {
        events.publish(agent.projectId, { type: 'agent.upserted', agent });
      }
      return result;
    },
  };
};
