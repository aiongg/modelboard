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
/** Characters of one background job's description. */
const JOB_MAX = 300;

type UserMessage = Extract<AgentEntry, { kind: 'user_message' }>;

/** For a chat that ran out of context, which another chat continues. */
export interface RanOut {
  /** Entries whose messages the new chat gets after the context: they are left out of it. */
  resent: ReadonlySet<string>;
}

const jobLine = ({ kind, description, startedAt }: Agent['backgroundTasks'][number]): string =>
  `- ${kind}, since ${startedAt}: ${clip(description.replace(/\s+/g, ' ').trim(), JOB_MAX)}`;

/** The background jobs that were running; null for none. */
const jobsOf = (agent: Agent): string | null => {
  if (agent.backgroundJobs === 0) return null;
  const unknown = agent.backgroundJobs - agent.backgroundTasks.length;
  return [
    'They may still run, but their news go to the last session. Check each, and start it again ' +
      'if it is gone and still needed.',
    [
      ...agent.backgroundTasks.map(jobLine),
      ...(unknown > 0 ? [`- ${String(unknown)} more without details`] : []),
    ].join('\n'),
  ].join('\n\n');
};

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
 * What a new conversation's first prompt carries about the earlier one, built from the transcript
 * and the task without a model call: why it starts afresh, its task packet, the owner's messages
 * and the end of the agent's replies. For a chat an account switch moved (`Agent.freshStart`), or
 * with `ranOut` for the chat that continues one that ran out of context.
 */
export const buildRestoreContext = async (
  repos: Repositories,
  transcripts: TranscriptReader,
  agent: Agent,
  ranOut?: RanOut,
): Promise<string> => {
  const [firstMessages, recent, replies, task] = await Promise.all([
    transcripts.listFirst(agent.id, 1, ['user_message']),
    transcripts.listRecent(agent.id, RECENT_SCAN, ['user_message']),
    transcripts.listRecent(agent.id, TAIL_SCAN, ['assistant_text']),
    // A worker on another machine has no tasks.
    agent.taskId === null ? Promise.resolve(undefined) : repos.tasks.findById(agent.taskId),
  ]);
  const shown = (e: AgentEntry): e is UserMessage =>
    ownerMessage(e) && ranOut?.resent.has(e.id) !== true;
  const first = firstMessages.find(shown) ?? null;
  const messages = spine(first, recent.filter(shown), recent.length === RECENT_SCAN);
  const joined = replies
    .flatMap((e) => (e.kind === 'assistant_text' && e.text.trim() !== '' ? [e.text.trim()] : []))
    .join('\n\n');
  const tail = joined.length <= TAIL_MAX ? joined : `…${joined.slice(-(TAIL_MAX - 1))}`;
  const packet = task ? await taskPacket(repos, task.id, true, null, agent.id) : null;

  const checkTree =
    'Before you change anything, check the working tree (git status, git diff) for work in ' +
    'progress.';
  const readMore = `Read more of it with agent_read on agent id ${agent.id} if you need to.`;
  const moved =
    'This chat moved to another account while its context was large, so this is a new ' +
    `conversation: the earlier one is not loaded. Below is what it was about. ${readMore} ` +
    `${checkTree} The message that woke this chat follows this block.`;
  const continued =
    'This session continues from one that ran out of context before a proper handoff. Below is ' +
    'what is known of it; a handoff shown there may be from an earlier session. ' +
    `${checkTree} ${readMore} What follows this block was not finished: messages there may have ` +
    'been worked on in part.';
  const jobs = ranOut ? jobsOf(agent) : null;
  const opening = firstMessages[0];
  const carried =
    ranOut && opening?.kind === 'user_message' ? (opening.pickup?.firstRequest ?? null) : null;
  const parts = [
    ranOut ? continued : moved,
    ...(packet === null ? [] : [`## Task\n\n${packet}`]),
    ...(jobs === null ? [] : [`## Background jobs that were running\n\n${jobs}`]),
    ...(carried === null ? [] : [`## First request, made in an earlier chat\n\n${carried}`]),
    ...(messages === '' ? [] : [`## The owner's messages\n\n${messages}`]),
    ...(tail === '' ? [] : [`## The end of the agent's replies\n\n${tail}`]),
  ];
  const attrs = `agent_id="${agent.id}" title="${attribute(agent.title)}"`;
  return [`<${TAG} ${attrs}>`, ...parts.map((p) => body(p, TAG)), `</${TAG}>`].join('\n\n');
};
