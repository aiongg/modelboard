import { handoffInstruction, HANDOFF_INTERRUPT_TOKENS } from '@modelboard/shared';
import type { Agent, Settings } from '@modelboard/shared';

const size = (tokens: number): string => `${String(Math.round(tokens / 1000))}k tokens`;

const lead = (usedTokens: number): string =>
  `Automatic message from Modelboard, not from the user: your context is about ${size(usedTokens)}.`;

/** What an agent at work gets once its context is large. */
export const handoffReminder = (usedTokens: number, onTask: boolean): string =>
  onTask
    ? `${lead(usedTokens)} If the owner waits for an answer or for something they just asked for, ` +
      'finish that first. Reach a stopping point, commit, let background work end, then call ' +
      'the handoff tool and end your turn. If only your report or closing the task is left, do ' +
      'that instead.'
    : `${lead(usedTokens)} Carry on with what the user asked. At the next stopping point, tell ` +
      'the user that the context is large and that they can continue in a new chat. Do not ' +
      'create a task or stop work because of this message.';

const JOBS =
  'name each background job that still runs (command, monitor or sub-agent), what it is for, ' +
  'where its output goes and how to start it again';

/** What an agent at work gets at the limit; a turn that goes on is interrupted later. */
export const handOffNow = (usedTokens: number, interruptAt: number, onTask: boolean): string => {
  const limit = `${lead(usedTokens)} That is the limit.`;
  const cut = `If you go on, the turn is interrupted at ${size(Math.min(interruptAt, HANDOFF_INTERRUPT_TOKENS))}.`;
  return onTask
    ? `${limit} Start nothing new. Commit what you have and call the handoff tool now, then end ` +
        `your turn; in the handoff, ${JOBS}. If only closing the task is left, do that instead. ${cut}`
    : `${limit} Start nothing new: end your turn now, saying where the work stands. You are then ` +
        `asked for a handoff, and the user goes on in a new chat. ${cut}`;
};

/** The text of the handoff turn at the limit. `prompts`: withdrawn before the owner answered. */
export const limitHandoffRequest = (
  settings: Pick<Settings, 'handoffInstruction'>,
  agent: Pick<Agent, 'taskId' | 'backgroundJobs'>,
  prompts: readonly string[],
): string => {
  const onTask = agent.taskId !== null;
  const parts = [
    // First, because a chat's instruction may be a slash command.
    handoffInstruction(settings, false, onTask),
    'This chat has reached its context limit, so this is its last turn. Also ' + JOBS + '.',
  ];
  if (prompts.length > 0) {
    parts.push(
      'These requests to the user were withdrawn unanswered. Put them in the handoff, for the ' +
        `next session to ask again:\n\n${prompts.join('\n\n')}`,
    );
  }
  if (!onTask) {
    parts.push('End the reply by telling the user that their next message opens a new chat.');
  }
  return parts.join('\n\n');
};

/** What the session after a handoff at the limit is told. */
export const LIMIT_HANDOFF_NOTE =
  'This session continues from an automatic handoff: the last session reached its context limit. ' +
  'Read the handoff below and go on with the work it was doing. Start again the background jobs ' +
  'it names, unless they still run, and ask again what it asked the user and was not answered. ' +
  'If the last session was waiting for input, wait for it.';

/** Left in a chat that ran out of context. */
export const FULL_CHAT_NOTICE = 'This chat was full, so it continues in a new session.';

/** What the session after one that ran out of context gets when no message waits. */
export const GO_ON_MESSAGE =
  'Automatic message from Modelboard, not from the user: go on with the work the last session was ' +
  'doing. If it was waiting for input, wait for it.';
