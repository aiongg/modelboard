import type { AccountName, AccountSwitchPlan } from '@modelboard/shared';
import { accountLabel, type PickerAccount } from './accounts.ts';

/** How the switch texts name the target: its label, or "the active account" for null. */
export const switchTargetLabel = (
  accounts: readonly PickerAccount[],
  account: AccountName | null,
): string => (account === null ? 'the active account' : accountLabel(accounts, account) || account);

const chatCount = (n: number): string => (n === 1 ? '1 chat' : `${String(n)} chats`);

const largeOnes = (n: number): string => (n === 1 ? '1 large one' : `${String(n)} large ones`);

/**
 * What applying the plan would do, as one line under the switch form, e.g. "20 chats move to B.
 * 3 large ones start fresh with a summary of their chat the next time they run. The main chat
 * writes a handoff first. 2 already on B."
 */
export const accountSwitchPreview = (plan: AccountSwitchPlan, label: string): string => {
  const fresh = plan.fresh.length;
  const handingOff = plan.handOff.length;
  const already = plan.already.length;
  const elsewhere = plan.otherMachine.length;
  const moving = plan.switch.length + fresh + handingOff;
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
  const parts = [`${chatCount(moving)} ${moving === 1 ? 'moves' : 'move'} to ${label}.`];
  if (fresh > 0) {
    parts.push(
      fresh === 1
        ? `${largeOnes(fresh)} starts fresh with a summary of its chat the next time it runs.`
        : `${largeOnes(fresh)} start fresh with a summary of their chat the next time they run.`,
    );
  }
  if (handingOff > 0) parts.push('The main chat writes a handoff first.');
  if (already > 0) parts.push(`${String(already)} already on ${label}.`);
  return [...parts, ...skipped].join(' ');
};

/**
 * The notice once the server has switched, e.g. "Moved 20 chats to B. 3 large ones start fresh
 * the next time they run; the main chat hands off first."
 */
export const accountSwitchNotice = (plan: AccountSwitchPlan, label: string): string => {
  const fresh = plan.fresh.length;
  const handingOff = plan.handOff.length;
  const moving = plan.switch.length + fresh + handingOff;
  if (moving === 0) return `No chats to switch to ${label}.`;
  const head = `Moved ${chatCount(moving)} to ${label}.`;
  const freshPart =
    fresh === 0
      ? ''
      : fresh === 1
        ? `${largeOnes(fresh)} starts fresh the next time it runs`
        : `${largeOnes(fresh)} start fresh the next time they run`;
  const offPart = handingOff === 0 ? '' : 'the main chat hands off first';
  if (freshPart === '' && offPart === '') return head;
  if (freshPart === '') return `${head} The main chat hands off first.`;
  return offPart === '' ? `${head} ${freshPart}.` : `${head} ${freshPart}; ${offPart}.`;
};
