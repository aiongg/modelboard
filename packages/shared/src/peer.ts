import { z } from 'zod';
import { AgentStatus, AgentTitle } from './agent.ts';
import { MachineMode } from './machine-mode.ts';
import { AgentId, MachineId, ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/**
 * Agents messaging, reading and listing other agents with the peer tools. Every agent of the
 * board is in the hub's database, and the hub's agent host runs the tools for every agent, so
 * the tools look agents up there; `machine` names the computer an agent runs on. The host
 * limits each sender's messages (`PEER_RATE`), the messages and senders of each computer to
 * agents on other computers (`PEER_MACHINE_RATE`, `PEER_MACHINE_SENDERS`) and each computer's
 * looks at other computers' agents (`PEER_READ_RATE`).
 */

/** How the peer tools name the hub. A paired machine's id is a UUID. */
export const HUB_MACHINE_ID = 'hub';

/** Messages one sending agent may send, and per how long. */
export const PEER_RATE = { messages: 10, perMs: 60_000 } as const;
/** Messages all agents of one computer together may send to agents on other computers. */
export const PEER_MACHINE_RATE = { messages: 30, perMs: 60_000 } as const;
/**
 * Distinct agents of one computer that may send to other computers in the window.
 */
export const PEER_MACHINE_SENDERS = { senders: 20, perMs: 10 * 60_000 } as const;
/** Lists and reads the agents of one computer may make of agents on other computers. */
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
export const PEER_HOPS_MAX = 20;

/** A message's place in a chain of agent messages (`PEER_HOPS_MAX`). */
export const PeerHops = z.number().int().min(1);

/** The last reply a peer reads is cut to this many characters. */
export const PEER_REPLY_MAX = 20_000;

/** An agent as other agents see it in a list. */
export const PeerAgent = z.object({
  id: AgentId,
  title: AgentTitle,
  status: AgentStatus,
  projectId: ProjectId,
  /** The project's folder on its machine. */
  folder: z.string(),
  lastActivityAt: Timestamp.nullable(),
  /** The task the agent works on, with its key (e.g. AT-20); null for a chat. */
  task: z.object({ key: z.string(), title: z.string() }).nullable().default(null),
});
export type PeerAgent = z.infer<typeof PeerAgent>;

export const PeerAgentDetail = PeerAgent.extend({
  /** The agent's last reply, cut to `PEER_REPLY_MAX`; null before its first. */
  lastReply: z.string().nullable(),
});
export type PeerAgentDetail = z.infer<typeof PeerAgentDetail>;

export { MachineMode } from './machine-mode.ts';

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
  name: z.string().max(200).default(''),
  mode: MachineMode,
  allowAgents: z.boolean(),
  online: z.boolean(),
});
export type InternalMachine = z.infer<typeof InternalMachine>;
export const InternalMachinesResponse = z.object({ machines: z.array(InternalMachine) });
export type InternalMachinesResponse = z.infer<typeof InternalMachinesResponse>;

/**
 * Served on the server's internal socket (`peerApiFiles`), behind its Bearer secret, for this
 * computer's agent host: `machines()` lists the paired machines, and `machine(id, path)` is
 * `/api<path>` on that machine for a path under `/runner/`, passed over its link (body and
 * response streamed).
 */
export const internalApiPaths = {
  machines: () => '/internal/machines',
  machine: (id: string, path: string) => `/internal/machines/${id}${path}`,
} as const;
