import { accountSwitchMove } from '@modelboard/shared';
import type { AccountName, AccountSwitchMove, Agent, AgentId, Settings } from '@modelboard/shared';
import { NotFoundError } from '../domain/errors.ts';
import { applyAccountMove } from './account-switch.ts';
import type { CoreDeps } from './deps.ts';

/** A chat the automatic account moved, as stored before and after, and how it moved. */
export interface MovedAgent {
  before: Agent;
  after: Agent;
  move: AccountSwitchMove;
}

/**
 * The agent host's writes for the automatic account (`Settings.autoAccount`): the default account
 * new chats take, and a full chat's move to it.
 */
export const makeAutoAccountUseCases = ({
  tx,
  clock,
  events,
  boardEvents,
}: Pick<CoreDeps, 'tx' | 'clock' | 'events' | 'boardEvents'>) => ({
  /**
   * Makes `account` the default while the automatic account is on; the settings as stored, or
   * null when nothing changed.
   */
  setAutoAccount: async (account: AccountName): Promise<Settings | null> => {
    const saved = await tx.run(async (r) => {
      const settings = await r.settings.get();
      if (!settings.autoAccount || settings.defaultAccount === account) return null;
      const next = { ...settings, defaultAccount: account };
      await r.settings.save(next);
      return next;
    });
    if (saved) boardEvents.publishBoard({ type: 'settings.changed' });
    return saved;
  },

  /**
   * Moves the chat to `target` without a handoff: at most `handoffAboveTokens` of context it
   * resumes its conversation there, above that its next turn starts a new one with a summary.
   */
  moveAgentAccount: async (
    id: AgentId,
    target: AccountName,
    handoffAboveTokens: number,
  ): Promise<MovedAgent> => {
    const moved = await tx.run(async (r) => {
      const before = await r.agents.findById(id);
      if (!before) throw new NotFoundError('agent', id);
      const move = accountSwitchMove(before, target, handoffAboveTokens, true, false);
      const after = await applyAccountMove(r, before, move, target, clock.now());
      return { before, after, move };
    });
    if (moved.after !== moved.before) {
      events.publish(moved.after.projectId, { type: 'agent.upserted', agent: moved.after });
    }
    return moved;
  },

  /**
   * A switch's main chat whose account became full: its pending handoff turn (which would run
   * on that account) is dropped, and its next turn starts fresh with a summary instead.
   */
  dropSwitchHandoff: async (id: AgentId): Promise<void> => {
    const changed = await tx.run(async (r) => {
      const agent = await r.agents.findById(id);
      if (agent?.freshStart?.handOff !== true) return null;
      const now = clock.now();
      const freshStart = { ...agent.freshStart, handOff: false };
      await r.agents.setFreshStart(id, freshStart, now);
      return { ...agent, freshStart, updatedAt: now };
    });
    if (changed) events.publish(changed.projectId, { type: 'agent.upserted', agent: changed });
  },
});

export type AutoAccountUseCases = ReturnType<typeof makeAutoAccountUseCases>;
