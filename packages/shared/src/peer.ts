import { z } from 'zod';
import { AgentStatus, AgentTitle } from './agent.ts';
import { MachineName, MESSAGE_TEXT_MAX } from './api.ts';
import { AgentId, MachineId, MessageId, ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/**
 * Agents messaging, reading and listing agents on other machines. Three surfaces:
 *
 * - The peer api (`peerApiPaths`), served by each instance's server on a unix socket for the
 *   agent host on the same computer, behind a secret in a file only the user can read. It routes
 *   to this instance, to a paired machine (this instance is its hub) or to the hub (this
 *   instance is a machine). Never reachable from a browser or over a link.
 * - Hub → machine: the hub calls the machine's `/api/peer/...` over the machine's link. Only the
 *   hub's server reaches it; it is not passed through `/api/machines/<id>/`.
 * - Machine → hub: the machine calls the hub's `/api/link/peer/...` over HTTPS with its pairing
 *   credential as a Bearer token, while the hub allows it for that machine
 *   (`MachineSummary.allowAgents`, off by default).
 *
 * Both receiving routes check the sender's machine against the link the request came over and
 * limit each sender's messages (`PEER_RATE`), each machine's messages and senders
 * (`PEER_MACHINE_RATE`, `PEER_MACHINE_SENDERS`) and each machine's reads (`PEER_READ_RATE`).
 */

/** How a machine names its hub as a target or sender. A paired machine's id is a UUID. */
export const HUB_MACHINE_ID = 'hub';

/** Messages one sending agent may send to agents on one instance, and per how long. */
export const PEER_RATE = { messages: 10, perMs: 60_000 } as const;
/** Messages all agents of one machine together may send to agents on one instance. */
export const PEER_MACHINE_RATE = { messages: 30, perMs: 60_000 } as const;
/**
 * Distinct sending agents one machine may send from in the window, so that a machine cannot
 * escape `PEER_RATE` by naming a new sender for every message.
 */
export const PEER_MACHINE_SENDERS = { senders: 20, perMs: 10 * 60_000 } as const;
/** Lists and reads one machine's agents may make of agents on one instance. */
export const PEER_READ_RATE = { requests: 60, perMs: 60_000 } as const;
/**
 * Peer messages one agent may have waiting: delivered and not yet taken by a turn. Beyond this,
 * sends to it are refused until it has worked through them.
 */
export const PEER_QUEUE_MAX = 50;
/**
 * The longest chain of agent messages: a message sent from a turn that a message with `hops` h
 * started carries h + 1, and one sent from any other turn carries 1. Sends past this are refused.
 */
export const PEER_HOPS_MAX = 6;

/** A message's place in a chain of agent messages (`PEER_HOPS_MAX`). */
export const PeerHops = z.number().int().min(1);

/** The last reply a peer reads is cut to this many characters. */
export const PEER_REPLY_MAX = 20_000;

/** Who sent a peer message, as it travels between instances and is stored with the message. */
export const PeerSender = z.object({
  /** How the receiving instance names the sender's machine: `hub`, or the machine's id. */
  machineId: MachineId,
  machineName: z.string().max(200),
  agentId: AgentId,
  title: z.string().max(200),
});
export type PeerSender = z.infer<typeof PeerSender>;

/** An agent as other agents see it in a list. */
export const PeerAgent = z.object({
  id: AgentId,
  title: AgentTitle,
  status: AgentStatus,
  projectId: ProjectId,
  /** The project's folder on its machine. */
  folder: z.string(),
  lastActivityAt: Timestamp.nullable(),
});
export type PeerAgent = z.infer<typeof PeerAgent>;

export const PeerAgentDetail = PeerAgent.extend({
  /** The agent's last reply, cut to `PEER_REPLY_MAX`; null before its first. */
  lastReply: z.string().nullable(),
});
export type PeerAgentDetail = z.infer<typeof PeerAgentDetail>;

/**
 * Hub → machine and machine → hub:
 * - GET `<base>/agents` → `PeerAgentsResponse`: the sessions of open tasks and the
 *   open chats, in every project.
 * - GET `<base>/agents/<id>` → `PeerAgentResponse`; 404 for an unknown agent.
 * - POST `<base>/agents/<id>/messages` `PeerSendInput` → 202. Safe to retry with the same
 *   `messageId`. 403 when `sender.machineId` is not the machine the request came from, 429
 *   `rate_limited` past a limit, 503 `unavailable` when the target agent's worker runs a release
 *   that cannot take agent messages.
 * `<base>` is `/api/peer` on a machine and `/api/link/peer` on a hub.
 */
export const peerRoutePaths = {
  agents: (base: string) => `${base}/agents`,
  agent: (base: string, id: AgentId) => `${base}/agents/${id}`,
  messages: (base: string, id: AgentId) => `${base}/agents/${id}/messages`,
} as const;
export const PEER_BASE_ON_MACHINE = '/api/peer';
export const PEER_BASE_ON_HUB = '/api/link/peer';

export const PeerAgentsResponse = z.object({ agents: z.array(PeerAgent) });
export type PeerAgentsResponse = z.infer<typeof PeerAgentsResponse>;

export const PeerAgentResponse = z.object({ agent: PeerAgentDetail });
export type PeerAgentResponse = z.infer<typeof PeerAgentResponse>;

const PeerText = z.string().trim().min(1).max(MESSAGE_TEXT_MAX);

export const PeerSendInput = z.object({
  messageId: MessageId,
  text: PeerText,
  sender: PeerSender,
  /** Releases before it send none: their messages count as the first of a chain. */
  hops: PeerHops.default(1),
});
export type PeerSendInput = z.infer<typeof PeerSendInput>;

/** POST `peerApiPaths.request()` on the peer api, with `Authorization: Bearer <secret>`. */
export const peerApiPaths = { request: () => '/peer' } as const;

/**
 * A target machine: omitted for this instance, `hub` for this instance's hub, or a machine
 * paired with this instance. A machine names only itself and its hub: a hub does not relay
 * between its machines.
 */
const Target = { machine: MachineId.optional() };
/** The agent on this instance that makes the request; the server reads its title. */
const Caller = { from: AgentId };

/**
 * The peer api's one request. Answers:
 * - `machines` → `PeerMachinesResponse`: what `machine` may name here.
 * - `list` → `PeerAgentsResponse`. `read` → `PeerAgentResponse`. `send` → 202, no body.
 * Errors are `ApiErrorBody`: 404 `not_found` (agent or machine), 403 `forbidden` (a machine
 * this instance cannot reach, or a caller that is not an agent here), 403 `peer_not_allowed`
 * (the hub has not allowed this machine's agents), 429 `rate_limited`, 503
 * `machine_unavailable` (the target is offline; nothing is queued).
 */
export const PeerRequest = z.discriminatedUnion('op', [
  z.object({ op: z.literal('machines'), ...Caller }),
  z.object({ op: z.literal('list'), ...Caller, ...Target }),
  z.object({ op: z.literal('read'), ...Caller, ...Target, agentId: AgentId }),
  z.object({
    op: z.literal('send'),
    ...Caller,
    ...Target,
    agentId: AgentId,
    /** Chosen by the caller; a retry with the same id delivers once. */
    messageId: MessageId,
    text: PeerText,
    hops: PeerHops.default(1),
  }),
]);
export type PeerRequest = z.infer<typeof PeerRequest>;

export const PeerMachine = z.object({
  /** `hub`, or a paired machine's id. */
  id: MachineId,
  name: MachineName,
  online: z.boolean(),
});
export type PeerMachine = z.infer<typeof PeerMachine>;

export const PeerMachinesResponse = z.object({ machines: z.array(PeerMachine) });
export type PeerMachinesResponse = z.infer<typeof PeerMachinesResponse>;

/** How a paired machine runs: as a full instance, being moved, or as a runner for the hub's database. */
export const MachineMode = z.enum(['instance', 'moving', 'runner']);
export type MachineMode = z.infer<typeof MachineMode>;

/** One write a machine captured, as `GET /api/runner/outbox` streams it (one JSON object per line). */
export const OutboxOpWire = z.object({
  seq: z.number().int().positive(),
  id: z.string(),
  tbl: z.string(),
  op: z.string(),
  key: z.string(),
  row: z.record(z.string(), z.unknown()).nullable(),
  schema: z.number().int().nonnegative().default(0),
  at: z.string(),
});
export type OutboxOpWire = z.infer<typeof OutboxOpWire>;

/** The body of `POST /api/runner/outbox/ack`: the hub applied every op up to `upTo`. */
export const OutboxAckInput = z.object({ upTo: z.number().int().nonnegative() });
export type OutboxAckInput = z.infer<typeof OutboxAckInput>;

/** A paired machine as the hub's host sees it. */
export const InternalMachine = z.object({
  id: MachineId,
  mode: MachineMode,
  allowAgents: z.boolean(),
  online: z.boolean(),
});
export type InternalMachine = z.infer<typeof InternalMachine>;
export const InternalMachinesResponse = z.object({ machines: z.array(InternalMachine) });
export type InternalMachinesResponse = z.infer<typeof InternalMachinesResponse>;

/**
 * Served on the peer api's socket, with the same Bearer secret, for the hub's agent host:
 * `machines()` lists the paired machines, and `machine(id, path)` is `/api<path>` on that machine,
 * passed over its link (body and response streamed).
 */
export const internalApiPaths = {
  machines: () => '/internal/machines',
  machine: (id: string, path: string) => `/internal/machines/${id}${path}`,
} as const;
