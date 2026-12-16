import type { Account, AccountName, AccountSwitchPlan } from '@modelboard/shared';
import { accountLabel } from './accounts.ts';

/** How the switch texts name the target: its label, or "the active account" for null. */
export const switchTargetLabel = (
  accounts: readonly Account[],
  account: AccountName | null,
): string => (account === null ? 'the active account' : accountLabel(accounts, account) || account);

const chats = (n: number): string => (n === 1 ? '1 open chat' : `${String(n)} open chats`);

const switches = (n: number): string =>
  n === 1 ? 'switches at its next pause' : 'switch at their next pause';

const handsOff = (n: number): string => (n === 1 ? 'hands off' : 'hand off');

/**
 * What applying the plan would do, as one line under the switch form, e.g. "9 open chats: 6
 * switch at their next pause, 3 hand off. 2 already on B."
 */
export const accountSwitchPreview = (plan: AccountSwitchPlan, label: string): string => {
  const switching = plan.switch.length;
  const handingOff = plan.handOff.length;
  const already = plan.already.length;
  const elsewhere = plan.otherMachine.length;
  const moving = switching + handingOff;
  const skipped = elsewhere === 0 ? [] : [`${String(elsewhere)} on another machine, skipped.`];
  if (moving === 0) {
    if (already === 0 && elsewhere === 0) return 'No open chats to switch.';
    if (elsewhere === 0) {
      return already === 1
        ? `The open chat is on ${label} already.`
        : `All ${String(already)} open chats are on ${label} already.`;
    }
    const on = already === 0 ? [] : [`${String(already)} already on ${label}.`];
    return ['Nothing to switch.', ...on, ...skipped].join(' ');
  }
  const head =
    handingOff === 0
      ? `${chats(moving)} ${switches(moving)}.`
      : switching === 0
        ? `${chats(moving)} ${handsOff(moving)}.`
        : `${chats(moving)}: ${String(switching)} ${switches(switching)}, ${String(handingOff)} ${handsOff(handingOff)}.`;
  const on = already === 0 ? [] : [`${String(already)} already on ${label}.`];
  return [head, ...on, ...skipped].join(' ');
};

/**
 * The notice once the server has switched, e.g. "Switching 9 chats to B: 6 at their next pause,
 * 3 hand off."
 */
export const accountSwitchNotice = (plan: AccountSwitchPlan, label: string): string => {
  const switching = plan.switch.length;
  const handingOff = plan.handOff.length;
  const moving = switching + handingOff;
  const count = moving === 1 ? '1 chat' : `${String(moving)} chats`;
  if (moving === 0) return `No chats to switch to ${label}.`;
  if (handingOff === 0) {
    return `Switching ${count} to ${label} at ${moving === 1 ? 'its' : 'their'} next pause.`;
  }
  if (switching === 0) return `${count} ${moving === 1 ? 'hands' : 'hand'} off to ${label}.`;
  const pause =
    switching === 1 ? '1 at its next pause' : `${String(switching)} at their next pause`;
  const off = handingOff === 1 ? '1 hands off' : `${String(handingOff)} hand off`;
  return `Switching ${count} to ${label}: ${pause}, ${off}.`;
};
