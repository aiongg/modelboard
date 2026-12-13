import type { BoardSlotUseCases } from '@modelboard/core';
import type { BoardSlotsResponse } from '@modelboard/shared';
import { PlaceOnBoardInput, RemoveFromBoardInput } from '@modelboard/shared';
import { Router } from 'express';
import type { RealtimeHub } from '../realtime-hub.ts';
import { openEventStream } from '../sse.ts';
import { parseWith } from '../validate.ts';

/** The owner's board, mounted at `/board`. Every instance has its own. */
export const boardRouter = (board: BoardSlotUseCases, hub: RealtimeHub): Router => {
  const router = Router();

  router.get('/slots', async (_req, res) => {
    const response: BoardSlotsResponse = { slots: await board.listSlots() };
    res.json(response);
  });

  router.post('/slots/place', async (req, res) => {
    const { ref, index } = parseWith(PlaceOnBoardInput, req.body);
    const response: BoardSlotsResponse = { slots: await board.place(ref, index) };
    res.json(response);
  });

  router.post('/slots/remove', async (req, res) => {
    const { ref } = parseWith(RemoveFromBoardInput, req.body);
    const response: BoardSlotsResponse = { slots: await board.remove(ref) };
    res.json(response);
  });

  router.get('/events', (req, res) => {
    openEventStream(req, res, (send, end) => hub.subscribeBoard(send, end));
  });

  return router;
};
