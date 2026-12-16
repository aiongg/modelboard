import type {
  AutoAccountUseCases,
  Clock,
  QuotaSource,
  Repositories,
  SettingsUseCases,
} from '@modelboard/core';
import {
  accountRefOf,
  accountTitle,
  accountUsable,
  chooseAccount,
  newMessageId,
  quotaFull,
  resolveAccountRef,
  sameAccount,
} from '@modelboard/shared';
import type {
  Account,
  AccountCandidate,
  AccountName,
  AccountRef,
  Agent,
  AgentId,
  AgentStatus,
  InternalConfigInput,
  InternalMessageInput,
  Settings,
  Timestamp,
} from '@modelboard/shared';
import type { Logger } from 'pino';

/** How often the default account is checked against the readings. */
const CHECK_MS = 60_000;
/** The least time an account counts as limited when the limit's reset time is unknown. */
const LIMIT_HOLD_MS = 15 * 60_000;
/** Readings older than this are refreshed before a limit stall is acted on. */
const FRESH_READING_MS = 2 * 60_000;
/** A chat in one of these has a turn under way or waiting: it finishes where it is. */
const BUSY: readonly AgentStatus[] = ['running', 'queued', 'awaiting_permission'];

/** The message that continues a chat moved after a turn stopped at the usage limit. */
export const continueAfterLimit = (from: string, to: string): string =>
  `Automatic message, not from the owner: your last turn stopped at the usage limit of ` +
  `account ${from}, and this chat has moved to account ${to}. Continue where you left off.`;

export interface AutoAccountDeps {
  repos: {
    agents: Pick<Repositories['agents'], 'findById'>;
    projects: Pick<Repositories['projects'], 'findById'>;
  };
  settings: Pick<SettingsUseCases, 'getSettings' | 'listAccounts' | 'listQuota'>;
  autoAccount: AutoAccountUseCases;
  quota: Pick<QuotaSource, 'refresh'>;
  supervisor: {
    sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void>;
    reloadConfig(agentId: AgentId, input: InternalConfigInput): Promise<void>;
  };
  clock: Clock;
  logger: Logger;
  checkMs?: number;
}

/**
 * This computer's accounts as they stand now, for the automatic account's decisions. Accounts are
 * by their name here; stored references are resolved against `accounts` (`resolveAccountRef`).
 */
interface Snapshot {
  settings: Settings;
  accounts: Account[];
  candidates: AccountCandidate[];
  /** The account `claude-account` reports as active, which chats without one use. */
  active: AccountName | null;
  /** The account new chats should take (`chooseAccount`). */
  current: AccountName | null;
  labels: ReadonlyMap<AccountName, string>;
  now: number;
}

interface Move {
  from: AccountName;
  to: AccountName;
}

/**
 * The automatic account (`Settings.autoAccount`) on this computer: keeps `defaultAccount` on the
 * account `chooseAccount` picks, moves a chat whose account is full (`chatFullPercent`) to it
 * before the chat's next turn, and continues a turn that stopped at the usage limit there.
 * Chats on paired machines are left as they are.
 */
export class AutoAccount {
  readonly #d: AutoAccountDeps;
  /** Accounts a turn found at their usage limit, with when and, when known, until when (ms). */
  readonly #limited = new Map<AccountName, { at: number; resetsAt: number | null }>();
  /** Chats a limit retry is being sent to. */
  readonly #retrying = new Set<AgentId>();
  #timer: NodeJS.Timeout | null = null;
  #checking: Promise<void> = Promise.resolve();

  constructor(deps: AutoAccountDeps) {
    this.#d = deps;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      this.#checkSoon();
    }, this.#d.checkMs ?? CHECK_MS);
    this.#timer.unref();
    this.#checkSoon();
  }

  /** Stops the timer; resolves once a check under way is done. */
  close(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    return this.#checking;
  }

  /**
   * Before a message reaches the chat: a chat whose account is full moves to the current
   * account, so the turn runs there.
   */
  async beforeTurn(agentId: AgentId): Promise<void> {
    const settings = await this.#d.settings.getSettings();
    if (!settings.autoAccount) return;
    const agent = await this.#movable(agentId);
    if (!agent) return;
    const snapshot = await this.#snapshot(settings);
    const move = this.#moveOf(agent, snapshot);
    if (move) await this.#apply(agentId, move, snapshot);
  }

  /**
   * A turn of the chat stopped at its account's usage limit: the account counts as limited, and
   * when another one is usable the chat moves there and is told to continue.
   */
  async onTurnLimit(agentId: AgentId, resetsAt: Timestamp | null): Promise<void> {
    if (this.#retrying.has(agentId)) return;
    const settings = await this.#d.settings.getSettings();
    if (!settings.autoAccount) return;
    const agent = await this.#d.repos.agents.findById(agentId);
    if (!agent) return;
    const project = await this.#d.repos.projects.findById(agent.projectId);
    if (project?.machineId !== null) return;
    const before = await this.#snapshot(settings);
    const account = nameOf(before, agent.account);
    if (account === null) return;
    this.#limited.set(account, {
      at: before.now,
      resetsAt: resetsAt === null ? null : Date.parse(resetsAt),
    });
    if (
      before.candidates.some(
        (c) => c.reading === null || before.now - Date.parse(c.reading.readAt) > FRESH_READING_MS,
      )
    ) {
      await this.#d.quota.refresh();
    }
    const snapshot = await this.#snapshot(await this.#d.settings.getSettings());
    await this.#keepDefault(snapshot);
    const latest = await this.#movable(agentId);
    const move = latest && this.#moveOf(latest, snapshot);
    if (!move) return;
    this.#retrying.add(agentId);
    try {
      if (!(await this.#apply(agentId, move, snapshot))) return;
      await this.#d.supervisor.sendMessage(agentId, {
        messageId: newMessageId(),
        text: continueAfterLimit(label(snapshot, move.from), label(snapshot, move.to)),
        source: 'user',
        attachments: [],
      });
    } finally {
      this.#retrying.delete(agentId);
    }
  }

  /**
   * Whether the chat's handoff turn would run on an account that is full for chats or limited:
   * no handoff turn runs there. Only while the automatic account is on, for chats on this
   * computer. A switch's handoff runs on `freshStart.from`, any other on the chat's account.
   */
  async handoffAccountFull(agent: Agent): Promise<boolean> {
    const settings = await this.#d.settings.getSettings();
    if (!settings.autoAccount) return false;
    const project = await this.#d.repos.projects.findById(agent.projectId);
    if (project?.machineId !== null) return false;
    const snapshot = await this.#snapshot(settings);
    const account = nameOf(
      snapshot,
      agent.freshStart === null ? agent.account : agent.freshStart.from,
    );
    return account !== null && this.#fullForChats(account, snapshot);
  }

  #checkSoon(): void {
    this.#checking = this.#checking
      .then(async () => {
        const settings = await this.#d.settings.getSettings();
        if (settings.autoAccount) await this.#keepDefault(await this.#snapshot(settings));
      })
      .catch((err: unknown) => {
        this.#d.logger.warn({ err }, 'checking the automatic account failed');
      });
  }

  async #keepDefault(snapshot: Snapshot): Promise<void> {
    const { settings, current } = snapshot;
    if (
      !settings.autoAccount ||
      current === null ||
      sameAccount(snapshot.accounts, current, settings.defaultAccount)
    ) {
      return;
    }
    await this.#d.autoAccount.setAutoAccount(refOf(snapshot, current));
    this.#d.logger.info({ account: current }, 'automatic account changed');
  }

  /** The chat, when the automatic account may move it: on this computer and between turns. */
  async #movable(agentId: AgentId): Promise<Agent | null> {
    const agent = await this.#d.repos.agents.findById(agentId);
    if (!agent || BUSY.includes(agent.status)) return null;
    const project = await this.#d.repos.projects.findById(agent.projectId);
    return project?.machineId === null ? agent : null;
  }

  /** Where the chat should go: off a full account to a usable current one; null to stay. */
  #moveOf(agent: Agent, snapshot: Snapshot): Move | null {
    const { settings, current, now } = snapshot;
    if (!settings.autoAccount) return null;
    const from = nameOf(snapshot, agent.account);
    if (from === null || current === null || current === from) return null;
    if (!this.#fullForChats(from, snapshot)) return null;
    const next = snapshot.candidates.find((c) => c.account === current);
    if (!next || !accountUsable(next, settings.newChatFullPercent, now)) return null;
    return { from, to: current };
  }

  /** The account is known here and not usable for a chat's turn (`chatFullPercent`, a limit). */
  #fullForChats(account: AccountName, snapshot: Snapshot): boolean {
    const c = snapshot.candidates.find((x) => x.account === account);
    return c !== undefined && !accountUsable(c, snapshot.settings.chatFullPercent, snapshot.now);
  }

  /** Moves the chat and tells it why; whether it moved. */
  async #apply(agentId: AgentId, move: Move, snapshot: Snapshot): Promise<boolean> {
    const moved = await this.#d.autoAccount.moveAgentAccount(
      agentId,
      refOf(snapshot, move.to),
      snapshot.settings.handoffAboveTokens,
    );
    if (moved.move === 'already' || moved.move === 'other_machine') return false;
    const config = ({ model, effort, account }: Agent) => ({ model, effort, account });
    await this.#d.supervisor.reloadConfig(agentId, {
      before: config(moved.before),
      after: config(moved.after),
      reason:
        `Moved to account ${label(snapshot, move.to)}: account ${label(snapshot, move.from)} ` +
        `reached ${this.#why(move.from, snapshot)}.`,
    });
    this.#d.logger.info({ agentId, ...move, how: moved.move }, 'moved a chat off a full account');
    return true;
  }

  #why(account: AccountName, snapshot: Snapshot): string {
    const c = snapshot.candidates.find((x) => x.account === account);
    if (!c || c.limited) return 'its usage limit';
    const weekly = c.reading && { ...c.reading, fiveHour: null };
    return quotaFull(weekly, snapshot.settings.chatFullPercent, snapshot.now)
      ? 'its weekly limit'
      : 'its 5-hour limit';
  }

  /** Reads the quota files: only while the automatic account is on (`settings`). */
  async #snapshot(settings: Settings): Promise<Snapshot> {
    const [accounts, { quota }] = await Promise.all([
      this.#d.settings.listAccounts(),
      this.#d.settings.listQuota(),
    ]);
    const now = Date.parse(this.#d.clock.now());
    const readings = new Map(quota.map((q) => [q.account, q]));
    // An account without a login has no UUID and no reading: no chat can run on it.
    const candidates = accounts.flatMap((a): AccountCandidate[] => {
      const q = readings.get(a.name);
      if (a.signedIn === false || (q?.accountUuid == null && q?.reading == null)) return [];
      return [
        {
          account: a.name,
          identity: a.identity,
          signedIn: true,
          reading: q.reading,
          limited: false,
        },
      ];
    });
    const partial = {
      settings,
      accounts,
      active: accounts.find((a) => a.active)?.name ?? null,
      labels: new Map(accounts.map((a) => [a.name, accountTitle(a)])),
      now,
    };
    const withLimits = this.#withLimits(candidates, now);
    return {
      ...partial,
      candidates: withLimits,
      current: chooseAccount(
        withLimits,
        settings.defaultAccount === null
          ? null
          : resolveAccountRef(accounts, settings.defaultAccount),
        settings.newChatFullPercent,
        now,
      ),
    };
  }

  /**
   * Marks the accounts a turn found at their limit: until the reset, or with no reset known,
   * until a reading taken after the limit shows the account under it, and `LIMIT_HOLD_MS` has
   * passed (a refresh right after the limit may not count it yet).
   */
  #withLimits(candidates: readonly AccountCandidate[], now: number): AccountCandidate[] {
    return candidates.map((c) => {
      const hit = this.#limited.get(c.account);
      if (!hit) return c;
      const limited =
        hit.resetsAt !== null
          ? now < hit.resetsAt
          : c.reading === null ||
            Date.parse(c.reading.readAt) <= hit.at ||
            now - hit.at < LIMIT_HOLD_MS ||
            quotaFull(c.reading, 100, now);
      if (!limited) this.#limited.delete(c.account);
      return { ...c, limited };
    });
  }
}

const label = (snapshot: Snapshot, account: AccountName): string =>
  snapshot.labels.get(account) ?? account;

/** The name of the account `ref` (null: the active one) points at here; null if none. */
const nameOf = (snapshot: Snapshot, ref: AccountRef | null): AccountName | null =>
  ref === null ? snapshot.active : resolveAccountRef(snapshot.accounts, ref);

/** What a write stores for the account named `name` (`accountRefOf`). */
const refOf = (snapshot: Snapshot, name: AccountName): AccountRef => {
  const account = snapshot.accounts.find((a) => a.name === name);
  return account === undefined ? name : accountRefOf(account);
};
