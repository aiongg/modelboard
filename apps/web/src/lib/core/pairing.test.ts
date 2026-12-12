import { expect, it } from 'vitest';
import { formatCountdown, installCommand } from './pairing.ts';

it('builds the install command from the board address and the code', () => {
  expect(installCommand('https://board.example/', 'ABCD-EFGH')).toBe(
    'curl -fsSL https://board.example/api/link/install.sh | sh -s -- ABCD-EFGH',
  );
});

it('counts down in minutes and seconds and ends at zero', () => {
  expect(formatCountdown(9 * 60_000 + 41_000)).toBe('9:41');
  expect(formatCountdown(4_200)).toBe('0:05');
  expect(formatCountdown(0)).toBeNull();
});
