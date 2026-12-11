import type { ItemUseCases } from '@modelboard/core';
import type { BoardItemResponse } from '@modelboard/shared';
import { BoardId, CreateBoardItemInput, ItemId, UpdateBoardItemPatch } from '@modelboard/shared';
import { Router } from 'express';
import type { AgentHostClient } from '../../agent-host/client.ts';
import { ignoreHostDown } from '../host-commands.ts';
import { parseWith } from '../validate.ts';

/** Mounted at /api: serves /boards/:boardId/items and /items/:id. */
export const itemsRouter = (items: ItemUseCases, host: AgentHostClient): Router => {
  const router = Router();

  router.post('/boards/:boardId/items', async (req, res) => {
    const boardId = parseWith(BoardId, req.params.boardId);
    const input = parseWith(CreateBoardItemInput, req.body);
    const { item, created } = await items.createItem(boardId, input);
    const response: BoardItemResponse = { item };
    res.status(created ? 201 : 200).json(response);
  });

  router.patch('/items/:id', async (req, res) => {
    const id = parseWith(ItemId, req.params.id);
    const patch = parseWith(UpdateBoardItemPatch, req.body);
    const response: BoardItemResponse = { item: await items.updateItem(id, patch) };
    res.json(response);
  });

  router.delete('/items/:id', async (req, res) => {
    const deleted = await items.deleteItem(parseWith(ItemId, req.params.id));
    // The agent record stays; closing its window only stops it.
    if (deleted?.kind === 'agent') await ignoreHostDown(host.stop(deleted.data.agentId), req.log);
    res.status(204).end();
  });

  return router;
};
