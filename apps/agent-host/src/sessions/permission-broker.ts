import { randomUUID } from 'node:crypto';
import { QuestionAnswers } from '@modelboard/shared';
import type {
  AgentId,
  AgentStatus,
  AskAnswer,
  EntryId,
  PermissionDecisionInput,
  PermissionRequestId,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { PermissionAnswer, PermissionAsk } from '../runtime/agent-runtime.ts';
import type { AgentRecords } from './agent-records.ts';
import type { MarkAnchor } from './session-files.ts';

interface PermissionEntry {
  id: EntryId;
  kind: 'permission_request';
  requestId: PermissionRequestId;
  toolName: string;
  input: Record<string, unknown>;
  title: string | null;
  reason: string | null;
  decision: 'pending' | 'allowed' | 'denied';
  answers: QuestionAnswers | null;
}

/**
 * Who settled a request: the owner in the permission prompt, the owner answering its ask, or the
 * system (interrupt, stop, shutdown).
 */
export type SettledBy = 'owner' | 'ask' | 'system';

export interface RequestOptions {
  /** Where the request shows; by default after the agent's last entry. */
  anchor?: Partial<MarkAnchor> | undefined;
  /** The request's id; a new one by default. */
  requestId?: PermissionRequestId;
  /** Called once, as the request is settled. */
  onSettle?: (answer: PermissionAnswer, by: SettledBy, askAnswer?: AskAnswer) => void;
  /** For an `AskUserQuestion` call: its answers from the answer to the request's ask. */
  answersOf?: (askAnswer: AskAnswer) => QuestionAnswers;
}

interface Pending {
  agentId: AgentId;
  entry: PermissionEntry;
  resolve: (answer: PermissionAnswer) => void;
  onSettle: RequestOptions['onSettle'];
  answersOf: RequestOptions['answersOf'];
}

const DENIED_BY_USER = 'The user denied this action.';

/**
 * Holds tool calls that auto mode escalated until the owner decides. Each request is stored as
 * a `permission_request` mark, counts in `Agent.waitingPrompts` until it is settled, and puts the
 * agent in `awaiting_permission`. A background sub-agent's request can outlast that status: the
 * main thread's turns set theirs meanwhile.
 */
export class PermissionBroker {
  readonly #records: AgentRecords;
  readonly #logger: Logger;
  readonly #pending = new Map<PermissionRequestId, Pending>();
  /** The status each waiting agent had before `awaiting_permission`. */
  readonly #before = new Map<AgentId, AgentStatus>();

  constructor(records: AgentRecords, logger: Logger) {
    this.#records = records;
    this.#logger = logger;
  }

  async request(
    agentId: AgentId,
    ask: PermissionAsk,
    options: RequestOptions = {},
  ): Promise<PermissionAnswer> {
    const requestId = options.requestId ?? (randomUUID() as PermissionRequestId);
    const entry: PermissionEntry = {
      id: requestId as string as EntryId,
      kind: 'permission_request',
      requestId,
      toolName: ask.toolName,
      input: ask.input,
      title: ask.title,
      reason: ask.reason,
      decision: 'pending',
      answers: null,
    };
    const answer = new Promise<PermissionAnswer>((resolve) => {
      this.#pending.set(requestId, {
        agentId,
        entry,
        resolve,
        onSettle: options.onSettle,
        answersOf: options.answersOf,
      });
    });
    const abort = (): void => {
      this.#settle(requestId, { behavior: 'deny', message: 'The turn was interrupted.' }, 'system');
    };
    ask.signal.addEventListener('abort', abort, { once: true });
    await this.#records.writeMark(agentId, entry, options.anchor);
    await this.#records.updateRuntime(agentId, (agent) => {
      const waitingPrompts = this.#countPending(agentId);
      // Settled while the mark was written.
      if (waitingPrompts === 0) return { waitingPrompts };
      if (agent.status !== 'awaiting_permission') this.#before.set(agentId, agent.status);
      return { status: 'awaiting_permission', waitingPrompts };
    });
    if (ask.signal.aborted) abort();
    return answer.finally(() => {
      ask.signal.removeEventListener('abort', abort);
    });
  }

  /**
   * False when no such request is waiting for this agent. Allowing with answers (given, or
   * read from the ask's answer) passes them to the tool as its input's `answers`.
   */
  decide(
    agentId: AgentId,
    requestId: PermissionRequestId,
    { decision, message, answers }: PermissionDecisionInput,
    via: 'owner' | 'ask' = 'owner',
    askAnswer?: AskAnswer,
  ): boolean {
    const p = this.#pending.get(requestId);
    if (p?.agentId !== agentId) return false;
    const given = answers ?? (askAnswer && p.answersOf?.(askAnswer));
    this.#settle(
      requestId,
      decision === 'deny'
        ? { behavior: 'deny', message: message ?? DENIED_BY_USER }
        : given === undefined
          ? { behavior: 'allow' }
          : { behavior: 'allow', updatedInput: { ...p.entry.input, answers: given } },
      via,
      askAnswer,
    );
    return true;
  }

  /** Denies every request the agent is waiting on. */
  denyAll(agentId: AgentId, message: string): void {
    for (const [requestId, p] of this.#pending) {
      if (p.agentId === agentId) this.#settle(requestId, { behavior: 'deny', message }, 'system');
    }
  }

  hasPending(agentId: AgentId): boolean {
    return this.#countPending(agentId) > 0;
  }

  #countPending(agentId: AgentId): number {
    return [...this.#pending.values()].filter((p) => p.agentId === agentId).length;
  }

  #settle(
    requestId: PermissionRequestId,
    answer: PermissionAnswer,
    by: SettledBy,
    askAnswer?: AskAnswer,
  ): void {
    const p = this.#pending.get(requestId);
    if (!p) return;
    this.#pending.delete(requestId);
    const decision = answer.behavior === 'allow' ? 'allowed' : 'denied';
    const fail = (err: unknown): void => {
      this.#logger.error({ err, agentId: p.agentId, requestId }, 'recording a decision failed');
    };
    const answers = answer.behavior === 'allow' ? answersIn(answer.updatedInput) : null;
    this.#records.updateMark(p.agentId, { ...p.entry, decision, answers }).catch(fail);
    this.#records
      .updateRuntime(p.agentId, (agent) => {
        const waitingPrompts = this.#countPending(p.agentId);
        if (waitingPrompts > 0) return { waitingPrompts };
        const before = this.#before.get(p.agentId) ?? 'running';
        this.#before.delete(p.agentId);
        return {
          waitingPrompts,
          ...(agent.status === 'awaiting_permission' && { status: before }),
        };
      })
      .catch(fail);
    p.onSettle?.(answer, by, askAnswer);
    p.resolve(answer);
  }
}

/** The `answers` an allowed `AskUserQuestion` call goes on with; null when it has none. */
export const answersIn = (input: Record<string, unknown> | undefined): QuestionAnswers | null => {
  const parsed = QuestionAnswers.safeParse(input?.['answers']);
  return parsed.success ? parsed.data : null;
};
