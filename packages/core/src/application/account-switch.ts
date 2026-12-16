import { accountSwitchMove } from '@modelboard/shared';
import type {
  AccountName,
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

const movesOf = async (
  r: Repositories,
  id: TaskId,
  target: AccountName | null,
  handoffAboveTokens: number,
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
  return {
    machineId,
    moves: agents.map((agent) => ({
      agent,
      move: accountSwitchMove(
        agent,
        target,
        handoffAboveTokens,
        (machineOf.get(agent.projectId) ?? null) === machineId,
      ),
    })),
  };
};

const planOf = (moves: readonly Move[]): AccountSwitchPlan => {
  const of = (move: AccountSwitchMove) =>
    moves.filter((m) => m.move === move).map((m) => m.agent.id);
  return {
    switch: of('switch'),
    handOff: of('hand_off'),
    already: of('already'),
    otherMachine: of('other_machine'),
  };
};

/**
 * Moving a task's open chats, and those of its sub-tasks at any depth, to another account
 * (`SwitchTaskAccountInput`). A chat with a small context gets the account at once and resumes
 * its conversation there from its next idle point; a larger one gets `handoffTo`, and the agent
 * host hands it off when it is next idle.
 */
export const makeAccountSwitch = ({
  repos,
  tx,
  clock,
  events,
  accounts,
}: Pick<CoreDeps, 'repos' | 'tx' | 'clock' | 'events' | 'accounts'>) => {
  /** This computer's accounts are known here; a machine's are checked by its own host. */
  const checkAccount = async (
    machineId: MachineId | null,
    target: AccountName | null,
  ): Promise<void> => {
    if (target === null || machineId !== null) return;
    if (!(await accounts.list()).some((a) => a.name === target)) {
      throw new InvalidInputError(`There is no account ${target} on this computer`);
    }
  };

  return {
    /** What `switchAccount` would do; writes nothing. */
    planAccountSwitch: async (
      id: TaskId,
      target: AccountName | null,
      handoffAboveTokens: number,
    ): Promise<AccountSwitchPlan> => {
      const { moves, machineId } = await movesOf(repos, id, target, handoffAboveTokens);
      await checkAccount(machineId, target);
      return planOf(moves);
    },

    /** Retry-safe: a repeat finds the chats moved and changes nothing. */
    switchAccount: async (
      id: TaskId,
      input: SwitchTaskAccountInput,
    ): Promise<{ plan: AccountSwitchPlan; changed: SwitchedAgent[] }> => {
      const target = input.account;
      const result = await tx.run(async (r) => {
        const { moves, machineId } = await movesOf(r, id, target, input.handoffAboveTokens);
        await checkAccount(machineId, target);
        const now = clock.now();
        const changed: SwitchedAgent[] = [];
        for (const { agent, move } of moves) {
          if (move === 'switch') {
            await r.agents.updateConfig(agent.id, { ...agent, account: target }, now);
            if (agent.handoffTo !== null) await r.agents.setHandoffTo(agent.id, null, now);
            changed.push({
              before: agent,
              agent: { ...agent, account: target, handoffTo: null, updatedAt: now },
            });
          } else if (move === 'hand_off' && agent.handoffTo?.account !== target) {
            const handoffTo = { account: target };
            await r.agents.setHandoffTo(agent.id, handoffTo, now);
            changed.push({ before: agent, agent: { ...agent, handoffTo, updatedAt: now } });
          } else if (move === 'already' && agent.handoffTo !== null) {
            await r.agents.setHandoffTo(agent.id, null, now);
            changed.push({ before: agent, agent: { ...agent, handoffTo: null, updatedAt: now } });
          }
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
