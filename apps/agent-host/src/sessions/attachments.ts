import type { AgentImage } from '@modelboard/core';
import { BOARD_TOOL_NAMES, type AttachmentSnapshot, type ItemId } from '@modelboard/shared';
import type { Prompt, PromptBlock } from '../runtime/agent-runtime.ts';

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
export const joinPrompts = (prompts: readonly Prompt[]): Prompt => {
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
export const messagePrompt = (
  text: string,
  attachments: readonly AttachmentSnapshot[],
  images: ReadonlyMap<ItemId, AgentImage> = new Map(),
): Prompt => {
  if (attachments.length === 0) return text;
  const intro =
    'The user attached these items from your board, as they were when the message was sent. ' +
    `Call ${BOARD_TOOL_NAMES.read} with an item's id for its current content.`;
  return joinPrompts([
    intro,
    ...attachments.map((attachment): Prompt => {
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
