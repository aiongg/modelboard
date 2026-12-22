import type { Agent } from './agent.ts';

/** At this much context an agent's next turn is its handoff turn. Fixed: no setting changes it. */
export const HANDOFF_LIMIT_TOKENS = 500_000;
/** A turn that goes on to this much context is interrupted for the handoff. */
export const HANDOFF_INTERRUPT_TOKENS = 600_000;
/** The same limits for models with small windows, as shares of the window. */
const LIMIT_WINDOW_SHARE = 0.75;
const INTERRUPT_WINDOW_SHARE = 0.85;

export interface HandoffLimits {
  limit: number;
  interrupt: number;
}

export const handoffLimits = (maxTokens: number): HandoffLimits => ({
  limit: Math.min(HANDOFF_LIMIT_TOKENS, Math.floor(maxTokens * LIMIT_WINDOW_SHARE)),
  interrupt: Math.min(HANDOFF_INTERRUPT_TOKENS, Math.floor(maxTokens * INTERRUPT_WINDOW_SHARE)),
});

/**
 * The chat may take no further turn but its handoff. One whose next turn starts a new
 * conversation anyway (`freshStart`) leaves its context behind.
 */
export const overHandoffLimit = (agent: Pick<Agent, 'context' | 'freshStart'>): boolean =>
  agent.context !== null &&
  agent.context.maxTokens > 0 &&
  agent.freshStart === null &&
  agent.context.usedTokens >= handoffLimits(agent.context.maxTokens).limit;
