import type { Agent, AgentEntry } from '@modelboard/shared';
import type { Repositories, TranscriptReader } from '../domain/ports.ts';
import { attribute, body, clip } from './pickup.ts';
import { taskPacket } from './task-sessions.ts';

const TAG = 'restored_chat';
/** Characters of one owner message. */
const MESSAGE_MAX = 1_500;
/** Characters of all owner messages together. */
const SPINE_MAX = 12_000;
/** Characters of the end of the agent's replies. */
const TAIL_MAX = 4_000;
/** Messages read from the end of the transcript. */
const RECENT_SCAN = 400;
/** Replies read from the end of the transcript. */
const TAIL_SCAN = 60;

type UserMessage = Extract<AgentEntry, { kind: 'user_message' }>;

const ownerMessage = (e: AgentEntry): e is UserMessage =>
  e.kind === 'user_message' && e.source === 'user' && !e.handoff && e.text.trim() !== '';

const render = (m: UserMessage): string => `### Owner\n\n${clip(m.text.trim(), MESSAGE_MAX)}`;

/**
 * The owner's messages: the first and the newest within `SPINE_MAX`, with a line for those left
 * out in between.
 */
const spine = (
  first: UserMessage | null,
  recent: readonly UserMessage[],
  full: boolean,
): string => {
  const rest = first === null ? recent : recent.filter((m) => m.id !== first.id);
  const head = first === null ? [] : [render(first)];
  let budget = SPINE_MAX - (head[0]?.length ?? 0);
  const kept: string[] = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const m = rest[i];
    if (!m) continue;
    const text = render(m);
    if (text.length > budget) break;
    kept.unshift(text);
    budget -= text.length;
  }
  const omitted = rest.length - kept.length;
  // A full scan that does not reach the first message left more out than it saw.
  const unseen = full && first !== null && !recent.some((m) => m.id === first.id);
  const gap =
    omitted > 0 || unseen
      ? [`(${String(omitted)}${unseen ? ' or more' : ''} messages in between left out)`]
      : [];
  return [...head, ...gap, ...kept].join('\n\n');
};

/**
 * What a chat's first prompt carries when an account switch made it start a new conversation
 * (`Agent.freshStart`), built from the transcript and the task without a model call: why it
 * starts afresh, its task packet, the owner's messages and the end of the agent's replies.
 */
export const buildRestoreContext = async (
  repos: Repositories,
  transcripts: TranscriptReader,
  agent: Agent,
): Promise<string> => {
  const [firstMessages, recent, replies, task] = await Promise.all([
    transcripts.listFirst(agent.id, 1, ['user_message']),
    transcripts.listRecent(agent.id, RECENT_SCAN, ['user_message']),
    transcripts.listRecent(agent.id, TAIL_SCAN, ['assistant_text']),
    // A worker on another machine has no tasks.
    agent.taskId === null ? Promise.resolve(undefined) : repos.tasks.findById(agent.taskId),
  ]);
  const first = firstMessages.find(ownerMessage) ?? null;
  const messages = spine(first, recent.filter(ownerMessage), recent.length === RECENT_SCAN);
  const joined = replies
    .flatMap((e) => (e.kind === 'assistant_text' && e.text.trim() !== '' ? [e.text.trim()] : []))
    .join('\n\n');
  const tail = joined.length <= TAIL_MAX ? joined : `…${joined.slice(-(TAIL_MAX - 1))}`;
  const packet = task ? await taskPacket(repos, task.id, true, null, agent.id) : null;

  const intro =
    'This chat moved to another account while its context was large, so this is a new ' +
    'conversation: the earlier one is not loaded. Below is what it was about. Read more of it ' +
    `with agent_read on agent id ${agent.id} if you need to. Before you change anything, ` +
    'check the working tree (git status, git diff) for work in progress. The message that ' +
    'woke this chat follows this block.';
  const parts = [
    intro,
    ...(packet === null ? [] : [`## Task\n\n${packet}`]),
    ...(messages === '' ? [] : [`## The owner's messages\n\n${messages}`]),
    ...(tail === '' ? [] : [`## The end of the agent's replies\n\n${tail}`]),
  ];
  const attrs = `agent_id="${agent.id}" title="${attribute(agent.title)}"`;
  return [`<${TAG} ${attrs}>`, ...parts.map((p) => body(p, TAG)), `</${TAG}>`].join('\n\n');
};
