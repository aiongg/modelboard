import type { AttachmentSnapshot } from '@modelboard/shared';
import { BOARD_TOOLS } from '../tools/board.ts';

const attribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** Content can't close its own block: `</board_item` becomes `<\/board_item`. */
const body = (content: string): string => content.replace(/<\/(board_item)/gi, '<\\/$1');

const block = ({ itemId, item }: AttachmentSnapshot): string =>
  item === null
    ? `Board item ${itemId} was attached, but it has been removed from the board.`
    : `<board_item id="${itemId}" kind="${item.kind}" title="${attribute(item.title)}">\n` +
      `${body(item.content)}\n</board_item>`;

/**
 * The prompt for one message: the attached items' snapshots, then what the user typed. The
 * model reads the content stored with the message's transcript entry, its closing tags neutralised.
 */
export const messagePrompt = (text: string, attachments: readonly AttachmentSnapshot[]): string => {
  if (attachments.length === 0) return text;
  const intro =
    'The user attached these items from your board, as they were when the message was sent. ' +
    `Call ${BOARD_TOOLS.read} with an item's id for its current content.`;
  return [intro, ...attachments.map(block), text].filter((part) => part !== '').join('\n\n');
};
