import { isOwnerTyped } from '@modelboard/shared';
import type { Agent, AgentEntry, AgentEntryKind } from '@modelboard/shared';
import type { TranscriptReader } from '../domain/ports.ts';
import type { TalkMessage } from '../domain/task-packet.ts';

/** Characters of conversation a new session gets, newest first. */
export const TALK_MAX = 30_000;
const OWNER_TEXT_MAX = 6_000;
const REPLY_MAX = 5_000;
/** Sessions read back from the one that handed off: the owner may not have written in the last. */
const SESSIONS_MAX = 6;
/** Entries read from the end of each; most messages in a lead's chat are other agents'. */
const SCAN = 600;
const KINDS: readonly AgentEntryKind[] = ['user_message', 'assistant_text', 'turn_result'];

const cut = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)}\n… (shortened)`;

/**
 * What the owner typed and the replies around it, oldest first. Of the agent's texts it keeps
 * those that answer the owner (to the end of that turn), the last before each of the owner's
 * messages, which is what they answered, and the chat's last. What other agents sent and the
 * replies to them are left out.
 */
export const ownerTalkOf = (entries: readonly AgentEntry[]): TalkMessage[] => {
  const talk: TalkMessage[] = [];
  let latest: TalkMessage | null = null;
  let answering = false;
  const keepLatest = (): void => {
    if (latest !== null) talk.push(latest);
    latest = null;
  };
  for (const entry of entries) {
    if (entry.kind === 'assistant_text') {
      if (entry.text.trim() === '') continue;
      latest = { at: entry.createdAt, author: entry.agentId, text: cut(entry.text, REPLY_MAX) };
    } else if (entry.kind === 'user_message') {
      const typed = isOwnerTyped(entry);
      if (typed || answering) keepLatest();
      if (!typed) continue;
      talk.push({ at: entry.createdAt, author: null, text: cut(entry.text, OWNER_TEXT_MAX) });
      answering = true;
    } else if (entry.kind === 'turn_result') {
      if (answering) keepLatest();
      answering = false;
    }
  }
  keepLatest();
  return talk;
};

/**
 * The end of the owner's conversation on a task, oldest first, at most `TALK_MAX` characters:
 * from session `from` and, while there is room, the sessions it continues.
 */
export const readOwnerTalk = async (
  transcripts: Pick<TranscriptReader, 'listRecent'>,
  sessions: readonly Agent[],
  from: Agent,
): Promise<TalkMessage[]> => {
  const talk: TalkMessage[] = [];
  let room = TALK_MAX;
  let session: Agent | undefined = from;
  for (let n = 0; session !== undefined && n < SESSIONS_MAX; n++) {
    const messages = ownerTalkOf(await transcripts.listRecent(session.id, SCAN, KINDS));
    // Without the owner in it, an earlier session's last text is no part of the conversation.
    const said = n === 0 || messages.some((m) => m.author === null) ? messages : [];
    for (const message of said.toReversed()) {
      if (message.text.length > room) return talk.reverse();
      room -= message.text.length;
      talk.push(message);
    }
    const parent: Agent['parentAgentId'] = session.parentAgentId;
    session = parent === null ? undefined : sessions.find((s) => s.id === parent);
  }
  return talk.reverse();
};
