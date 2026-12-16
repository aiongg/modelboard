import { accountRefOf, accountSwitchMove } from '@modelboard/shared';
import type {
  Account,
  AccountName,
  AccountRef,
  AccountSwitchMove,
  Agent,
  AgentId,
  MachineId,
  Settings,
} from '@modelboard/shared';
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
  accounts,
}: Pick<CoreDeps, 'tx' | 'clock' | 'events' | 'boardEvents' | 'accounts'>) => ({
  /**
   * Makes `account` the default of the computer `machineId` (null: this one; a paired machine's
   * is `Settings.machineAccounts`) while the automatic account is on; the settings as stored, or
   * null when nothing changed.
   */
  setAutoAccount: async (
    account: AccountRef,
    machineId: MachineId | null = null,
  ): Promise<Settings | null> => {
    const saved = await tx.run(async (r) => {
      const settings = await r.settings.get();
      if (!settings.autoAccount) return null;
      const stored =
        machineId === null ? settings.defaultAccount : settings.machineAccounts[machineId];
      if (stored === account) return null;
      const next =
        machineId === null
          ? { ...settings, defaultAccount: account }
          : { ...settings, machineAccounts: { ...settings.machineAccounts, [machineId]: account } };
      await r.settings.save(next);
      return next;
    });
    if (saved) boardEvents.publishBoard({ type: 'settings.changed' });
    return saved;
  },

  /**
   * Moves the chat to `target` without a handoff: at most `handoffAboveTokens` of context it
   * resumes its conversation there, above that its next turn starts a new one with a summary.
   * `machineAccounts`: the accounts of the chat's computer when it is a paired machine.
   */
  moveAgentAccount: async (
    id: AgentId,
    target: AccountRef,
    handoffAboveTokens: number,
    machineAccounts?: readonly Account[],
  ): Promise<MovedAgent> => {
    // Read before the transaction: it runs `claude-account`.
    const list = machineAccounts ?? (await accounts.list());
    const moved = await tx.run(async (r) => {
      const before = await r.agents.findById(id);
      if (!before) throw new NotFoundError('agent', id);
      const move = accountSwitchMove(before, target, handoffAboveTokens, true, false, list);
      const after = await applyAccountMove(r, before, move, target, clock.now());
      return { before, after, move };
    });
    if (moved.after !== moved.before) {
      events.publish(moved.after.projectId, { type: 'agent.upserted', agent: moved.after });
    }
    return moved;
  },

  /**
   * Rewrites this computer's stored account names to login emails (`STORE_ACCOUNT_EMAILS`), by
   * `list`, its accounts: the chats of its own projects (`account`, `freshStart.from`) and its
   * settings (`defaultAccount`, `accountLabels` keys, where a label kept by email wins). A name
   * whose account has no known login stays. Safe to repeat; the chats it changed.
   */
  storeAccountEmails: async (list: readonly Account[]): Promise<Agent[]> => {
    const emailOf = new Map<AccountName, AccountRef>();
    for (const a of list) {
      const ref = accountRefOf(a, true);
      if (ref !== a.name) emailOf.set(a.name, ref);
    }
    if (emailOf.size === 0) return [];
    const swap = (ref: AccountRef | null): AccountRef | null =>
      ref === null ? null : (emailOf.get(ref) ?? ref);
    const result = await tx.run(async (r) => {
      const found = await r.agents.listByAccounts([...emailOf.keys()]);
      const machines = await r.agents.machineOf(found.map((a) => a.id));
      const now = clock.now();
      const changed: Agent[] = [];
      for (const agent of found) {
        // A paired machine's chats use that machine's accounts.
        if (machines.get(agent.id) !== null) continue;
        const account = swap(agent.account);
        const freshStart =
          agent.freshStart === null
            ? null
            : { ...agent.freshStart, from: swap(agent.freshStart.from) };
        if (account !== agent.account) {
          await r.agents.updateConfig(agent.id, { ...agent, account }, now);
        }
        if (freshStart?.from !== agent.freshStart?.from) {
          await r.agents.setFreshStart(agent.id, freshStart, now);
        }
        changed.push({ ...agent, account, freshStart, updatedAt: now });
      }
      const settings = await r.settings.get();
      const labels: Record<string, string> = {};
      const renamed: [string, string][] = [];
      for (const [key, label] of Object.entries(settings.accountLabels)) {
        const email = emailOf.get(key);
        if (email === undefined) labels[key] = label;
        else renamed.push([email, label]);
      }
      for (const [email, label] of renamed) labels[email] ??= label;
      const next: Settings = {
        ...settings,
        defaultAccount: swap(settings.defaultAccount),
        accountLabels: labels,
      };
      const settingsChanged = next.defaultAccount !== settings.defaultAccount || renamed.length > 0;
      if (settingsChanged) await r.settings.save(next);
      return { changed, settingsChanged };
    });
    for (const agent of result.changed) {
      events.publish(agent.projectId, { type: 'agent.upserted', agent });
    }
    if (result.settingsChanged) boardEvents.publishBoard({ type: 'settings.changed' });
    return result.changed;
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
