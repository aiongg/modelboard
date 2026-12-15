import { randomUUID } from 'node:crypto';
import type { AgentId, AskAnswer, EntryId, PermissionRequestId } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { PermissionAnswer, PermissionAsk } from '../runtime/agent-runtime.ts';
import type { AgentRecords } from './agent-records.ts';
import type { MarkAnchor } from './session-files.ts';

interface PermissionEntry {
  id: EntryId;
  kind: 'permission_request';
  requestId: PermissionRequestId;
  toolName: string;
  input: unknown;
  title: string | null;
  reason: string | null;
  decision: 'pending' | 'allowed' | 'denied';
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
}

interface Pending {
  agentId: AgentId;
  entry: PermissionEntry;
  resolve: (answer: PermissionAnswer) => void;
  onSettle: RequestOptions['onSettle'];
}

const DENIED_BY_USER = 'The user denied this action.';

/**
 * Holds tool calls that auto mode escalated until the owner decides. Each request is stored as
 * a `permission_request` mark and puts the agent in `awaiting_permission`.
 */
export class PermissionBroker {
  readonly #records: AgentRecords;
  readonly #logger: Logger;
  readonly #pending = new Map<PermissionRequestId, Pending>();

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
    };
    const answer = new Promise<PermissionAnswer>((resolve) => {
      this.#pending.set(requestId, { agentId, entry, resolve, onSettle: options.onSettle });
    });
    const abort = (): void => {
      this.#settle(requestId, { behavior: 'deny', message: 'The turn was interrupted.' }, 'system');
    };
    ask.signal.addEventListener('abort', abort, { once: true });
    await this.#records.writeMark(agentId, entry, options.anchor);
    await this.#records.setStatus(agentId, 'awaiting_permission');
    if (ask.signal.aborted) abort();
    return answer.finally(() => {
      ask.signal.removeEventListener('abort', abort);
    });
  }

  /** False when no such request is waiting for this agent. */
  decide(
    agentId: AgentId,
    requestId: PermissionRequestId,
    decision: 'allow' | 'deny',
    message?: string,
    via: 'owner' | 'ask' = 'owner',
    askAnswer?: AskAnswer,
  ): boolean {
    if (this.#pending.get(requestId)?.agentId !== agentId) return false;
    this.#settle(
      requestId,
      decision === 'allow'
        ? { behavior: 'allow' }
        : { behavior: 'deny', message: message ?? DENIED_BY_USER },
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
    return [...this.#pending.values()].some((p) => p.agentId === agentId);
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
    this.#records.updateMark(p.agentId, { ...p.entry, decision }).catch(fail);
    if (!this.hasPending(p.agentId)) {
      this.#records
        .updateRuntime(p.agentId, (agent) =>
          agent.status === 'awaiting_permission' ? { status: 'running' } : {},
        )
        .catch(fail);
    }
    p.onSettle?.(answer, by, askAnswer);
    p.resolve(answer);
  }
}
