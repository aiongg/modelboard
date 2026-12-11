/**
 * Delay before reconnect attempt `attempt` (1-based): exponential with equal jitter, so
 * clients that lost the server together don't all return at once.
 */
export const reconnectDelay = (
  attempt: number,
  random: () => number = Math.random,
  baseMs = 1_000,
  maxMs = 30_000,
): number => {
  const ceiling = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return ceiling / 2 + random() * (ceiling / 2);
};
