import type { SearchUseCases } from '@modelboard/core';
import type { SearchResponse } from '@modelboard/shared';
import { SearchQuery } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/** GET /api/search?q=&project=: tasks, cards and chats, best first. */
export const searchRouter = (search: SearchUseCases): Router => {
  const router = Router();
  router.get('/', async (req, res) => {
    const { q, project } = parseWith(SearchQuery, req.query);
    const response: SearchResponse = { hits: await search.search(q, project) };
    res.json(response);
  });
  return router;
};
