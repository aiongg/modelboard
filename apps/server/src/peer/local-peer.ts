import type { AgentUseCases } from '@modelboard/core';
import type {
  AgentId,
  MessageId,
  MessageSource,
  PeerAgent,
  PeerAgentDetail,
} from '@modelboard/shared';
import type { AgentHostClient } from '../agent-host/client.ts';
import { ApiHttpError } from '../http/errors.ts';
import { PeerRateLimit } from './rate-limit.ts';

/** A message from an agent: one on this instance, or one on another machine. */
export type AgentSource = Exclude<MessageSource, 'user'>;

/** What agents (here or on other machines) may do with the agents on this instance. */
export class LocalPeer {
  constructor(
    private readonly agents: AgentUseCases,
    private readonly host: AgentHostClient,
    private readonly limit: PeerRateLimit = new PeerRateLimit(),
  ) {}

  list(): Promise<PeerAgent[]> {
    return this.agents.listForPeers();
  }

  read(id: AgentId): Promise<PeerAgentDetail> {
    return this.agents.readForPeer(id);
  }

  /** Delivers once per message id; throws `rate_limited` past the limits. */
  async send(
    id: AgentId,
    message: { messageId: MessageId; text: string },
    source: AgentSource,
  ): Promise<void> {
    const target = await this.agents.getAgent(id);
    const peer = 'peer' in source ? source.peer : null;
    if (peer === null && source.agentId === id) {
      throw new ApiHttpError('validation_failed', 'An agent cannot message itself');
    }
    const sender = `${peer?.machineId ?? ''}/${source.agentId}`;
    this.limit.check(sender, peer?.title ?? 'This agent', target, message.messageId);
    await this.host.sendMessage(id, { ...message, attachments: [], source });
    this.limit.record(sender, target, message.messageId);
  }
}
