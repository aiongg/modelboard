import { DEFAULT_SETTINGS } from '@modelboard/shared';
import type { ModelOption } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { heldMachineSettings } from './machineDefaults.ts';

const models: ModelOption[] = [
  { id: 'm-1', displayName: 'M1', efforts: ['low'], defaultEffort: 'low' },
];
const hub = {
  ...DEFAULT_SETTINGS,
  defaultAccount: 'hub-account',
  machineAccounts: { m2: 'a@example.test' },
};

it('starts new chats on a held machine with its automatic account while automatic', () => {
  expect(heldMachineSettings({ ...hub, autoAccount: true }, models, 'm2').defaultAccount).toBe(
    'a@example.test',
  );
  expect(
    heldMachineSettings({ ...hub, autoAccount: true }, models, 'm3').defaultAccount,
  ).toBeNull();
  expect(heldMachineSettings({ ...hub, autoAccount: true }, [], 'm2').defaultAccount).toBe(
    'a@example.test',
  );
});

it("follows the machine's active account when the choice is not automatic", () => {
  expect(
    heldMachineSettings({ ...hub, autoAccount: false }, models, 'm2').defaultAccount,
  ).toBeNull();
});
