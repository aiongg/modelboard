import { MessageId, PickupSnapshot, Timestamp } from '@modelboard/shared';
import type { AgentId, InternalMessageInput } from '@modelboard/shared';
import { z } from 'zod';

/**
 * What the hub's host knows about one chat with a large context, kept so that a restart neither
 * repeats nor misses anything (`HandoffGuard` in the agent host).
 */
export const HandoffGuardState = z.object({
  phase: z.enum([
    /** Its turns are watched; one that ends over the limit is followed by the handoff turn. */
    'watching',
    /** Its turn was interrupted; the handoff turn is requested once it has ended. */
    'interrupting',
    /** The handoff turn is requested or running. */
    'requested',
    /** A chat without a task wrote its handoff: the next message opens the chat that goes on. */
    'written',
    /** No handoff came of it: the held messages go to the chat itself. */
    'returning',
  ]),
  /** The context size the last reminder was for. */
  remindedAt: z.number().nullable().default(null),
  /** The `turnStartedAt` of the turn told to hand off now, or interrupted. */
  toldTurn: Timestamp.nullable().default(null),
  interruptedTurn: Timestamp.nullable().default(null),
  interruptedAt: Timestamp.nullable().default(null),
  /** The turn the owner stopped, which no handoff follows. */
  stoppedTurn: Timestamp.nullable().default(null),
  /** Since when a prompt has kept the chat from its handoff, and its context then. */
  promptSince: Timestamp.nullable().default(null),
  promptTokens: z.number().default(0),
  /** The prompts withdrawn for the handoff, as text for its request. */
  prompts: z.array(z.string()).default([]),
  requestedAt: Timestamp.nullable().default(null),
  /** `Agent.handoff.turnStartedAt` at the request: a later one is the requested turn. */
  handoffBefore: Timestamp.nullable().default(null),
  /** Handoff turns that failed since the last message. */
  failures: z.number().default(0),
  /** Decided but perhaps not sent: sent again with its id after a restart. */
  outgoing: z
    .object({ messageId: MessageId, kind: z.enum(['note', 'request']), text: z.string() })
    .nullable()
    .default(null),
  /** The chat that goes on for a chat picked up from; its id is stored before it exists. */
  successor: z.string().nullable().default(null),
  /**
   * The chat is full, or is over the limit and wrote no handoff: the chat that goes on gets what
   * the transcript tells (`buildRestoreContext`).
   */
  ranOut: z.boolean().default(false),
  /** The `turnStartedAt` of the turn that failed because the conversation no longer fits. */
  fullTurn: Timestamp.nullable().default(null),
  /** The successor's pickup while it goes out with a message. */
  pickup: PickupSnapshot.nullable().default(null),
});
export type HandoffGuardState = z.infer<typeof HandoffGuardState>;

export interface HandoffGuardRow {
  agentId: AgentId;
  /** Nothing to follow up until its next turn or message. */
  settled: boolean;
  state: HandoffGuardState;
}

export interface HeldMessage {
  agentId: AgentId;
  input: InternalMessageInput;
}
