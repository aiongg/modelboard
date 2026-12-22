import { hostToolName } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { HandoffReminder } from '../src/sessions/handoff-reminder.ts';

const setup = (threshold: number | null = 250_000, onTask = true) => {
  const reminder = new HandoffReminder(() => Promise.resolve(threshold), onTask);
  const at = async (kTokens: number, tools = ['Bash']) => {
    reminder.noteContext(kTokens * 1000);
    return (await reminder.afterTools(tools)) !== null;
  };
  /** The sizes, in thousands of tokens, at which a reminder came. */
  const remindedAt = async (sizes: number[]) => {
    const hits: number[] = [];
    for (const size of sizes) if (await at(size)) hits.push(size);
    return hits;
  };
  return { reminder, at, remindedAt };
};

describe('HandoffReminder', () => {
  it('reminds at the threshold and at each further 50k', async () => {
    const { remindedAt } = setup();
    expect(await remindedAt([249, 262, 270, 299, 301, 340, 350, 399])).toEqual([262, 301, 350]);
  });

  it('reminds a session resumed far over the threshold once', async () => {
    const { remindedAt } = setup();
    expect(await remindedAt([420, 421, 449, 450])).toEqual([420, 450]);
  });

  it('starts over once the context is back below the threshold', async () => {
    const { remindedAt } = setup();
    expect(await remindedAt([310, 30, 200, 255])).toEqual([310, 255]);
  });

  it('never reminds when off', async () => {
    const { remindedAt } = setup(null);
    expect(await remindedAt([300, 900])).toEqual([]);
  });

  it('stays quiet once the session handed off or closed; a failed call does not count', async () => {
    const { reminder, at } = setup();
    const handoff = hostToolName('handoff');
    expect(await at(260, [handoff])).toBe(false);
    reminder.noteToolCall(handoff, true);
    expect(await at(261)).toBe(true);
    reminder.noteToolCall(hostToolName('close'), false);
    expect(await at(320)).toBe(false);
  });

  it('asks a chat without a task to tell the user, not to hand off', async () => {
    const { reminder } = setup(250_000, false);
    reminder.noteContext(262_300);
    const text = await reminder.afterTools(['Bash']);
    expect(text).toContain('262k tokens');
    expect(text).toContain('new chat');
    expect(text).not.toContain('handoff');
  });
});
