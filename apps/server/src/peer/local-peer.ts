import type { AgentUseCases } from '@modelboard/core';
import type {
  AgentId,
  MessageId,
  MessageSource,
  PeerAgent,
  PeerAgentDetail,
} from '@modelboard/shared';
import { PEER_HOPS_MAX } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { AgentHostClient } from '../agent-host/client.ts';
import { ApiHttpError } from '../http/errors.ts';
import { PeerRateLimit } from './rate-limit.ts';

/** A message from an agent: one on this instance, or one on another machine. */
export type AgentSource = Exclude<MessageSource, 'user'>;

/**
 * Who looks at agents here: a machine (`hub`, or a paired machine's id) or this instance's own
 * agent `agentId`.
 */
export type PeerReader = { machineId: string } | { agentId: AgentId };

/** What agents (here or on other machines) may do with the agents on this instance. */
export class LocalPeer {
  constructor(
    private readonly agents: AgentUseCases,
    private readonly host: AgentHostClient,
    private readonly logger: Logger,
    private readonly limit: PeerRateLimit = new PeerRateLimit(),
  ) {}

  list(reader: PeerReader): Promise<PeerAgent[]> {
    this.#look(reader, null);
    return this.agents.listForPeers();
  }

  read(id: AgentId, reader: PeerReader): Promise<PeerAgentDetail> {
    this.#look(reader, id);
    return this.agents.readForPeer(id);
  }

  /** Delivers once per message id; throws `rate_limited` past the limits. */
  async send(
    id: AgentId,
    message: { messageId: MessageId; text: string; midTurn?: boolean },
    source: AgentSource,
  ): Promise<void> {
    const peer = 'peer' in source ? source.peer : null;
    if (peer === null && source.agentId === id) {
      throw new ApiHttpError('validation_failed', 'An agent cannot message itself');
    }
    if ((source.hops ?? 1) > PEER_HOPS_MAX) {
      throw new ApiHttpError(
        'rate_limited',
        `the message would be number ${String(source.hops)} in a chain of messages between ` +
          `agents, more than ${String(PEER_HOPS_MAX)}`,
      );
    }
    const target = await this.agents.getAgent(id);
    if (target.closedAt !== null) throw new ApiHttpError('not_found', `agent ${id} not found`);
    const reservation = this.limit.reserve(
      {
        machineId: peer?.machineId ?? null,
        agentId: source.agentId,
        title: peer?.title ?? 'This agent',
      },
      target,
      message.messageId,
    );
    try {
      await this.host.sendMessage(id, { ...message, attachments: [], source });
    } catch (err) {
      reservation.release();
      throw err;
    }
    reservation.commit();
  }

  /** Counts a remote machine's look against its limit and logs who looked; never the content. */
  #look(reader: PeerReader, agentId: AgentId | null): void {
    if ('machineId' in reader) this.limit.read(reader.machineId);
    this.logger.info(
      { ...reader, ...(agentId !== null && { target: agentId }) },
      agentId === null ? 'peer listed agents' : 'peer read an agent',
    );
  }
}
