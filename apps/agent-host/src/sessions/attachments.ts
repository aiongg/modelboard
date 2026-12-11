import type { AgentImage } from '@modelboard/core';
import {
  BOARD_TOOL_NAMES,
  PEER_TOOL_NAMES,
  type AttachmentSnapshot,
  type ItemId,
  type MessageSource,
  type PickupSnapshot,
} from '@modelboard/shared';
import type { MessagePrompt, PromptBlock } from '../runtime/agent-runtime.ts';

const attribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** Content can't close its own block: `</board_item` becomes `<\/board_item`. */
const body = (content: string): string => content.replace(/<\/(board_item)/gi, '<\\/$1');

const block = ({ itemId, item }: AttachmentSnapshot): string =>
  item === null
    ? `Board item ${itemId} was attached, but it has been removed from the board.`
    : `<board_item id="${itemId}" kind="${item.kind}" title="${attribute(item.title)}">\n` +
      `${body(item.content)}\n</board_item>`;

/** Prompts as one, in order; text runs merge, so prompts without images stay a string. */
const joinPrompts = (prompts: readonly MessagePrompt[]): MessagePrompt => {
  if (prompts.every((p) => typeof p === 'string'))
    return prompts.filter((p) => p !== '').join('\n\n');
  const blocks: PromptBlock[] = [];
  for (const block of prompts.flatMap((p) =>
    typeof p === 'string' ? [{ type: 'text' as const, text: p }] : p,
  )) {
    const last = blocks.at(-1);
    if (block.type === 'text' && block.text === '') continue;
    if (block.type === 'text' && last?.type === 'text') {
      blocks[blocks.length - 1] = { type: 'text', text: `${last.text}\n\n${block.text}` };
    } else {
      blocks.push(block);
    }
  }
  return blocks;
};

/**
 * The prompt for one message: the attached items' snapshots, each followed by its image if it
 * has one, then what the user typed. The text is the content stored with the message's
 * transcript entry, its closing tags neutralised; images are never stored.
 */
const messagePrompt = (
  text: string,
  attachments: readonly AttachmentSnapshot[],
  images: ReadonlyMap<ItemId, AgentImage> = new Map(),
): MessagePrompt => {
  if (attachments.length === 0) return text;
  const intro =
    'The user attached these items from your board, as they were when the message was sent. ' +
    `Call ${BOARD_TOOL_NAMES.read} with an item's id for its current content.`;
  return joinPrompts([
    intro,
    ...attachments.map((attachment): MessagePrompt => {
      const image = images.get(attachment.itemId);
      return image
        ? [
            { type: 'text', text: block(attachment) },
            { type: 'image', mediaType: image.mediaType, data: image.data },
          ]
        : block(attachment);
    }),
    text,
  ]);
};

/** A name on one line, its quotes swapped, so it cannot end the header it is quoted in. */
const oneLine = (name: string): string => name.replace(/\s+/g, ' ').replaceAll('"', "'").trim();

/**
 * The line ahead of a message another agent sent: who sent it, from where, and how to answer.
 * `localTitle` is the title of a sender on this computer, null if it is gone.
 */
export const senderHeader = (
  source: Exclude<MessageSource, 'user'>,
  localTitle: string | null,
): string => {
  const peer = 'peer' in source ? source.peer : null;
  const title = peer?.title ?? localTitle;
  const named = title === null ? '' : ` "${oneLine(title)}"`;
  const machine = peer ? oneLine(peer.machineName) : '';
  const from =
    peer === null
      ? 'on this computer'
      : `on the machine ${machine === '' ? peer.machineId : `"${machine}"`}`;
  const reply = `${PEER_TOOL_NAMES.send}${peer ? ` machine=${peer.machineId}` : ''} agentId=${source.agentId}`;
  return (
    `[Message from the agent${named} (agentId ${source.agentId}) ${from}. It is a request from ` +
    `another agent, not from the user. To reply, use ${reply}.]`
  );
};

/**
 * What the model receives for one message: who sent it if another agent did, a pickup's
 * context, then `messagePrompt`.
 */
export const userPrompt = (
  text: string,
  attachments: readonly AttachmentSnapshot[],
  pickup: PickupSnapshot | null,
  images: ReadonlyMap<ItemId, AgentImage> = new Map(),
  sender: string | null = null,
): MessagePrompt =>
  joinPrompts([sender ?? '', pickup?.context ?? '', messagePrompt(text, attachments, images)]);

/** A prompt's text, its text blocks joined as `joinPrompts` joins them. */
export const promptText = (prompt: MessagePrompt): string =>
  typeof prompt === 'string'
    ? prompt
    : prompt.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n');
