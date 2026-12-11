/**
 * The command to paste on the computer that should join this board. The one place that knows
 * how a machine is installed: change it here when the installer moves.
 */
export const installCommand = (boardAddress: string, code: string): string =>
  `curl -fsSL ${boardAddress.replace(/\/+$/, '')}/api/link/install.sh | sh -s -- ${code}`;

/** `m:ss` for the time left, or null once it is over. */
export const formatCountdown = (remainingMs: number): string | null => {
  if (remainingMs <= 0) return null;
  const seconds = Math.ceil(remainingMs / 1000);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
};
