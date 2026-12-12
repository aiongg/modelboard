import type { HistoryUseCases } from '@modelboard/core';
import type {
  HistoryAccountsResponse,
  HistoryChunksResponse,
  HistoryConversationResponse,
  HistoryConversationsResponse,
  HistoryProjectsResponse,
  HistorySearchResponse,
  HistorySimilarResponse,
  HistoryUsageResponse,
} from '@modelboard/shared';
import {
  HistoryChunksQuery,
  HistoryConversationId,
  HistoryConversationsQuery,
  HistorySearchQuery,
  HistorySimilarQuery,
  HistoryUsageQuery,
} from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/** Mounted at /api/history: search and a reader over the machine's transcript index. */
export const historyRouter = (history: HistoryUseCases): Router => {
  const router = Router();

  router.get('/search', async (req, res) => {
    const response: HistorySearchResponse = await history.search(
      parseWith(HistorySearchQuery, req.query),
    );
    res.json(response);
  });

  router.get('/similar', async (req, res) => {
    const response: HistorySimilarResponse = await history.similar(
      parseWith(HistorySimilarQuery, req.query),
    );
    res.json(response);
  });

  router.get('/conversations', async (req, res) => {
    const response: HistoryConversationsResponse = await history.conversations(
      parseWith(HistoryConversationsQuery, req.query),
    );
    res.json(response);
  });

  router.get('/conversations/:id', async (req, res) => {
    const response: HistoryConversationResponse = await history.conversation(
      parseWith(HistoryConversationId, req.params.id),
    );
    res.json(response);
  });

  router.get('/conversations/:id/chunks', async (req, res) => {
    const response: HistoryChunksResponse = await history.chunks(
      parseWith(HistoryConversationId, req.params.id),
      parseWith(HistoryChunksQuery, req.query),
    );
    res.json(response);
  });

  router.get('/projects', async (_req, res) => {
    const response: HistoryProjectsResponse = await history.projects();
    res.json(response);
  });

  router.get('/accounts', async (_req, res) => {
    const response: HistoryAccountsResponse = await history.accounts();
    res.json(response);
  });

  router.get('/usage', async (req, res) => {
    const response: HistoryUsageResponse = await history.usage(
      parseWith(HistoryUsageQuery, req.query),
    );
    res.json(response);
  });

  return router;
};
