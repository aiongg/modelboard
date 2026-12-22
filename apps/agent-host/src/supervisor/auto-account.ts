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
  AUTOMATIC_MESSAGE_START,
  chooseAccount,
  mergeQuota,
  newMessageId,
  quotaFull,
  quotaKey,
  resolveAccountRef,
  sameAccount,
  toTimestamp,
  waitsOnOwner,
} from '@modelboard/shared';
import type {
  Account,
  AccountCandidate,
  AccountName,
  AccountQuota,
  AccountRef,
  Agent,
  AgentId,
  AgentStatus,
  InternalConfigInput,
  InternalMessageInput,
  MachineId,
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
/** A reading's window and a limit that reset this close together are the same window. */
const SAME_RESET_MS = 10 * 60_000;
/** A window used this much can be the one a limit is about; readings lag a little. */
const NEAR_LIMIT_PERCENT = 90;
/** A chat in one of these has a turn under way or waiting: it finishes where it is. */
const BUSY: readonly AgentStatus[] = ['running', 'queued'];

const isBusy = (agent: Agent): boolean => BUSY.includes(agent.status) || waitsOnOwner(agent);
/** Tasks stalled at the usage limit longer ago than this are left alone: a week has reset. */
const STALL_LOOKBACK_MS = 8 * 24 * 3600_000;

/** The message that continues a chat moved after a turn stopped at the usage limit. */
export const continueAfterLimit = (from: string, to: string): string =>
  `${AUTOMATIC_MESSAGE_START} your last turn stopped at the usage limit of ` +
  `account ${from}, and this chat has moved to account ${to}. Continue where you left off.`;

/** Paired machines' accounts and readings, as the hub's host reads them over their links. */
export interface MachineAccountSource {
  /** Runner-mode machines whose link is up. */
  online(): Promise<MachineId[]>;
  /** The machine's accounts, by its own names. */
  accounts(machineId: MachineId): Promise<Account[]>;
  /**
   * The machine's own readings; null when its release serves none. Such a release also cannot
   * tell the hub that a chat started fresh, so its chats are only moved to resume.
   */
  quota(machineId: MachineId): Promise<AccountQuota[] | null>;
  /** Drops what is kept of the machine's answers, so the next read asks again. */
  forget(machineId: MachineId): void;
}

export interface AutoAccountDeps {
  repos: {
    agents: Pick<Repositories['agents'], 'findById' | 'listByTasks'>;
    projects: Pick<Repositories['projects'], 'findById'>;
    tasks: Pick<Repositories['tasks'], 'listStalledSince'>;
  };
  settings: Pick<SettingsUseCases, 'getSettings' | 'listAccounts' | 'listQuota'>;
  autoAccount: AutoAccountUseCases;
  quota: Pick<QuotaSource, 'refresh'>;
  /** The hub's host: paired machines' chats follow the same rule over that machine's accounts. */
  machines?: MachineAccountSource;
  supervisor: {
    sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void>;
    reloadConfig(agentId: AgentId, input: InternalConfigInput): Promise<void>;
  };
  clock: Clock;
  logger: Logger;
  checkMs?: number;
}

/**
 * One computer's accounts as they stand now, for the automatic account's decisions. Accounts are
 * by their name there; stored references are resolved against `accounts` (`resolveAccountRef`).
 */
interface Snapshot {
  /** The computer: null for this one. */
  machineId: MachineId | null;
  /** Moved chats resume whatever their size: the machine can't report a fresh start. */
  resumeOnly: boolean;
  settings: Settings;
  accounts: Account[];
  candidates: AccountCandidate[];
  /** The account `claude-account` reports as active, which chats without one use. */
  active: AccountName | null;
  /** The account new chats there should take (`chooseAccount`). */
  current: AccountName | null;
  labels: ReadonlyMap<AccountName, string>;
  now: number;
}

interface Move {
  from: AccountName;
  to: AccountName;
}

/**
 * The automatic account (`Settings.autoAccount`), the same rule on every computer: keeps the
 * computer's default (`defaultAccount` for this one, `machineAccounts` for a paired machine) on
 * the account `chooseAccount` picks among that computer's accounts, moves a chat whose account is
 * full (`chatFullPercent`) to it before the chat's next turn, and continues a turn that stopped at
 * the usage limit there. A plan belongs to the person: a machine's account is weighed by the
 * newest reading of its login from any computer (`mergeQuota`). Paired machines only with
 * `machines` (the hub's host).
 */
export class AutoAccount {
  readonly #d: AutoAccountDeps;
  /**
   * Accounts a turn found at their usage limit (`limitKey`), with when and, when known, until
   * when (ms).
   */
  readonly #limited = new Map<string, { at: number; resetsAt: number | null }>();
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
    const found = await this.#movable(agentId);
    if (!found) return;
    const snapshot = await this.#snapshot(settings, found.machineId);
    const move = this.#moveOf(found.agent, snapshot);
    if (move) await this.#apply(agentId, move, snapshot);
  }

  /**
   * A turn of the chat stopped at the usage limit of `ranOn`, the account it ran on: that account
   * counts as limited. When the chat's own account is full too, the chat moves to a usable one;
   * it is told to continue on whichever it is then on. `ranOn` undefined (an earlier worker):
   * the readings tell which account it was (`limitOwner`).
   */
  async onTurnLimit(
    agentId: AgentId,
    resetsAt: Timestamp | null,
    ranOn?: AccountRef | null,
  ): Promise<void> {
    const stays = (reason: string, more: object = {}): void => {
      this.#d.logger.info({ agentId, reason, ...more }, 'a chat at the usage limit stays');
    };
    if (this.#retrying.has(agentId)) {
      stays('a move is under way');
      return;
    }
    const settings = await this.#d.settings.getSettings();
    if (!settings.autoAccount) return;
    const agent = await this.#d.repos.agents.findById(agentId);
    if (!agent) return;
    const machineId = await this.#machineOf(agent);
    if (machineId === undefined) {
      stays('its computer’s accounts are not known here');
      return;
    }
    if (machineId !== null) this.#d.machines?.forget(machineId);
    const before = await this.#snapshot(settings, machineId);
    const account = nameOf(before, agent.account);
    if (account === null) {
      stays('its account is not known', { account: agent.account });
      return;
    }
    const resets = resetsAt === null ? null : Date.parse(resetsAt);
    const full =
      (ranOn === undefined ? null : nameOf(before, ranOn)) ?? limitOwner(before, account, resets);
    this.#limited.set(limitKey(machineId, full), { at: before.now, resetsAt: resets });
    if (
      before.candidates.some(
        (c) => c.reading === null || before.now - Date.parse(c.reading.readAt) > FRESH_READING_MS,
      )
    ) {
      await this.#d.quota.refresh();
    }
    const snapshot = await this.#snapshot(await this.#d.settings.getSettings(), machineId);
    await this.#keepDefault(snapshot);
    const latest = await this.#movable(agentId);
    if (!latest) {
      stays('a turn is under way');
      return;
    }
    const move = this.#moveOf(latest.agent, snapshot);
    const own = nameOf(snapshot, latest.agent.account);
    if (!move && own !== null && own !== full && !this.#fullForChats(own, snapshot)) {
      // Its account was changed during the turn: it goes on there.
      await this.#continueOn(agentId, { from: full, to: own }, snapshot, true);
      return;
    }
    if (!move) {
      stays(
        snapshot.current === null || snapshot.current === account
          ? 'no other account is usable'
          : 'its account is usable again',
        { account, current: snapshot.current, machineId },
      );
      return;
    }
    await this.#continueOn(agentId, move, snapshot);
  }

  /**
   * Moves a chat whose turn stopped at the limit, unless it is `there` already, and tells it to
   * continue; once at a time.
   */
  async #continueOn(
    agentId: AgentId,
    move: Move,
    snapshot: Snapshot,
    there = false,
  ): Promise<void> {
    if (this.#retrying.has(agentId)) return;
    this.#retrying.add(agentId);
    try {
      if (there) {
        // Nothing changes, but the worker holds messages after a limit until the host has decided.
        const agent = await this.#d.repos.agents.findById(agentId);
        if (!agent) return;
        const { model, effort, account } = agent;
        const config = { model, effort, account };
        await this.#d.supervisor.reloadConfig(agentId, { before: config, after: config });
      } else if (!(await this.#apply(agentId, move, snapshot))) return;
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
   * Idle sessions of open tasks whose last turn stopped at the usage limit (`Task.stall`) and
   * whose account is still full move to the current account and continue, so a session the
   * limit stop missed does not wait for the reset. The stall's reset time marks the account
   * limited, as a host that restarted since has forgotten it.
   */
  async #continueStalled(settings: Settings): Promise<void> {
    const now = Date.parse(this.#d.clock.now());
    const since = toTimestamp(new Date(now - STALL_LOOKBACK_MS));
    const tasks = (await this.#d.repos.tasks.listStalledSince(since)).filter(
      (t) => t.stall?.reason === 'usage_limit',
    );
    if (tasks.length === 0) return;
    const sessions = await this.#d.repos.agents.listByTasks(tasks.map((t) => t.id));
    const snapshots = new Map<MachineId | null, Snapshot | undefined>();
    for (const task of tasks) {
      const session = sessions.filter((a) => a.taskId === task.id && a.closedAt === null).at(-1);
      if (!session || isBusy(session) || this.#retrying.has(session.id)) continue;
      const machineId = await this.#machineOf(session);
      if (machineId === undefined) continue;
      // A machine that can't be reached is tried again at the next check.
      let snapshot = snapshots.has(machineId)
        ? snapshots.get(machineId)
        : await this.#snapshot(settings, machineId).catch(() => undefined);
      snapshots.set(machineId, snapshot);
      if (!snapshot) continue;
      const account = nameOf(snapshot, session.account);
      const resetsAt = task.stall?.resetsAt ? Date.parse(task.stall.resetsAt) : null;
      if (account !== null && resetsAt !== null && resetsAt > now) {
        // The chat's account may have been changed since the turn that stalled.
        const key = limitKey(machineId, limitOwner(snapshot, account, resetsAt));
        if (!this.#limited.has(key)) {
          this.#limited.set(key, { at: now, resetsAt });
          snapshot = await this.#snapshot(settings, machineId);
          snapshots.set(machineId, snapshot);
          await this.#keepDefault(snapshot);
        }
      }
      const move = this.#moveOf(session, snapshot);
      if (move) await this.#continueOn(session.id, move, snapshot);
    }
  }

  /**
   * Whether the chat's handoff turn would run on an account that is full for chats or limited:
   * no handoff turn runs there. Only while the automatic account is on. A switch's handoff runs
   * on `freshStart.from`, any other on the chat's account.
   */
  async handoffAccountFull(agent: Agent): Promise<boolean> {
    const settings = await this.#d.settings.getSettings();
    if (!settings.autoAccount) return false;
    const machineId = await this.#machineOf(agent);
    if (machineId === undefined) return false;
    // A machine that can't be reached runs no handoff turn either.
    const snapshot = await this.#snapshot(settings, machineId).catch(() => null);
    if (snapshot === null) return false;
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
        if (!settings.autoAccount) return;
        const machines = (await this.#d.machines?.online().catch(() => [])) ?? [];
        for (const machineId of [null, ...machines]) {
          try {
            await this.#keepDefault(await this.#snapshot(settings, machineId));
          } catch (err) {
            this.#d.logger.warn({ err, machineId }, 'checking the automatic account failed');
          }
        }
        try {
          await this.#continueStalled(await this.#d.settings.getSettings());
        } catch (err) {
          this.#d.logger.warn({ err }, 'continuing chats stalled at the usage limit failed');
        }
      })
      .catch((err: unknown) => {
        this.#d.logger.warn({ err }, 'checking the automatic account failed');
      });
  }

  async #keepDefault(snapshot: Snapshot): Promise<void> {
    const { settings, current, machineId } = snapshot;
    if (
      !settings.autoAccount ||
      current === null ||
      sameAccount(snapshot.accounts, current, defaultOf(settings, machineId))
    ) {
      return;
    }
    await this.#d.autoAccount.setAutoAccount(refOf(snapshot, current), machineId);
    this.#d.logger.info({ account: current, machineId }, 'automatic account changed');
  }

  /**
   * The computer whose accounts the chat runs on: null for this one, a paired machine's id when
   * this host reads machines' accounts; undefined when neither.
   */
  async #machineOf(agent: Agent): Promise<MachineId | null | undefined> {
    const project = await this.#d.repos.projects.findById(agent.projectId);
    if (!project) return undefined;
    if (project.machineId === null) return null;
    return this.#d.machines ? project.machineId : undefined;
  }

  /** The chat and its computer, when the automatic account may move it: between turns. */
  async #movable(agentId: AgentId): Promise<{ agent: Agent; machineId: MachineId | null } | null> {
    const agent = await this.#d.repos.agents.findById(agentId);
    if (!agent || isBusy(agent)) return null;
    const machineId = await this.#machineOf(agent);
    return machineId === undefined ? null : { agent, machineId };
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
      snapshot.resumeOnly ? Number.MAX_SAFE_INTEGER : snapshot.settings.handoffAboveTokens,
      snapshot.machineId === null ? undefined : snapshot.accounts,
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
    this.#d.logger.info(
      { agentId, ...move, how: moved.move, machineId: snapshot.machineId },
      'moved a chat off a full account',
    );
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
  async #snapshot(settings: Settings, machineId: MachineId | null): Promise<Snapshot> {
    const { accounts, quota, resumeOnly } = await this.#accountsOf(machineId);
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
      machineId,
      resumeOnly,
      settings,
      accounts,
      active: accounts.find((a) => a.active)?.name ?? null,
      labels: new Map(accounts.map((a) => [a.name, accountTitle(a)])),
      now,
    };
    const withLimits = this.#withLimits(machineId, candidates, now);
    const stored = defaultOf(settings, machineId);
    return {
      ...partial,
      candidates: withLimits,
      current: chooseAccount(
        withLimits,
        stored === null ? null : resolveAccountRef(accounts, stored),
        settings.newChatFullPercent,
        now,
      ),
    };
  }

  /**
   * The computer's accounts and their readings. A paired machine's account takes the newest
   * reading of its login from this computer or the machine (`mergeQuota`).
   */
  async #accountsOf(
    machineId: MachineId | null,
  ): Promise<{ accounts: Account[]; quota: AccountQuota[]; resumeOnly: boolean }> {
    const machines = this.#d.machines;
    if (machineId === null || !machines) {
      const [accounts, { quota }] = await Promise.all([
        this.#d.settings.listAccounts(),
        this.#d.settings.listQuota(),
      ]);
      return { accounts, quota, resumeOnly: false };
    }
    const [accounts, own, { quota: here }] = await Promise.all([
      machines.accounts(machineId),
      machines.quota(machineId),
      this.#d.settings.listQuota(),
    ]);
    const ownOf = new Map((own ?? []).map((q) => [q.account, q]));
    const theirs = accounts.map(
      (a): AccountQuota =>
        ownOf.get(a.name) ?? {
          account: a.name,
          accountUuid: null,
          identity: a.identity,
          reading: null,
        },
    );
    const merged = mergeQuota([
      { machine: null, accounts: here },
      { machine: machineId, accounts: theirs },
    ]);
    return {
      accounts,
      resumeOnly: own === null,
      quota: theirs.map((q) => ({
        ...q,
        reading: merged.get(quotaKey(machineId, q.account))?.reading ?? null,
      })),
    };
  }

  /**
   * Marks the accounts a turn found at their limit: until the reset, or with no reset known,
   * until a reading taken after the limit shows the account under it, and `LIMIT_HOLD_MS` has
   * passed (a refresh right after the limit may not count it yet).
   */
  #withLimits(
    machineId: MachineId | null,
    candidates: readonly AccountCandidate[],
    now: number,
  ): AccountCandidate[] {
    return candidates.map((c) => {
      const key = limitKey(machineId, c.account);
      const hit = this.#limited.get(key);
      if (!hit) return c;
      const limited =
        hit.resetsAt !== null
          ? now < hit.resetsAt
          : c.reading === null ||
            Date.parse(c.reading.readAt) <= hit.at ||
            now - hit.at < LIMIT_HOLD_MS ||
            quotaFull(c.reading, 100, now);
      if (!limited) this.#limited.delete(key);
      return { ...c, limited };
    });
  }
}

/** What `#limited` keys an account of a computer by. */
const limitKey = (machineId: MachineId | null, account: AccountName): string =>
  `${machineId ?? ''}/${account}`;

/** Whether the account's reading shows a nearly used window that resets at `resetsAt`. */
const explainsLimit = ({ reading }: AccountCandidate, resetsAt: number): boolean =>
  [reading?.fiveHour, reading?.weekly].some(
    (w) =>
      w != null &&
      w.usedPercent >= NEAR_LIMIT_PERCENT &&
      Math.abs(Date.parse(w.resetsAt) - resetsAt) < SAME_RESET_MS,
  );

/**
 * The account a limit belongs to when only the chat's present `account` is known: another one
 * when its reading alone explains the limit, else `account`.
 */
const limitOwner = (
  { candidates }: Snapshot,
  account: AccountName,
  resetsAt: number | null,
): AccountName => {
  if (resetsAt === null) return account;
  const owners = candidates.filter((c) => explainsLimit(c, resetsAt)).map((c) => c.account);
  return owners.length === 1 && owners[0] !== undefined ? owners[0] : account;
};

/** The computer's stored automatic account: `defaultAccount`, or the machine's. */
const defaultOf = (settings: Settings, machineId: MachineId | null): AccountRef | null =>
  machineId === null ? settings.defaultAccount : (settings.machineAccounts[machineId] ?? null);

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
