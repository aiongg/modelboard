import { newAgentId, newItemId, NOT_A_CARD } from '@modelboard/shared';
import type {
  AgentItem,
  BoardId,
  BoardItem,
  ItemId,
  NoteItem,
  Timestamp,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { boardItemActions } from './boardActions.ts';

const at = '2026-01-01T00:00:00.000Z' as Timestamp;
const frame = { boardId: 'b' as BoardId, x: 0, y: 0, width: 96, height: 96, z: 1 };
const times = { ...NOT_A_CARD, createdAt: at, updatedAt: at };

it('attaches items on the board to an agent, never its own window', () => {
  const agentId = newAgentId();
  const own: AgentItem = { id: newItemId(), kind: 'agent', ...frame, ...times, data: { agentId } };
  const note: NoteItem = {
    id: newItemId(),
    kind: 'note',
    ...frame,
    ...times,
    data: { text: 'Plan', color: 'white' },
  };
  const items = new Map<ItemId, BoardItem>([
    [own.id, own],
    [note.id, note],
  ]);
  const attachItem = vi.fn(() => true);
  const actions = boardItemActions(
    { items, bringToFront: vi.fn(), commit: vi.fn() } as never,
    { get: () => undefined, attachItem },
    { centreOn: vi.fn() },
  );

  expect(actions.attachItem(agentId, note.id)).toBe(true);
  expect(actions.attachItem(agentId, own.id)).toBe(false);
  expect(actions.attachItem(agentId, newItemId())).toBe(false);
  expect(attachItem.mock.calls).toEqual([[agentId, note.id]]);
});
