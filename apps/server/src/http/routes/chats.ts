import { Router } from 'express';
import type { ChatActivityFeed } from '../chat-activity-feed.ts';
import { openEventStream } from '../sse.ts';

export const chatsRouter = (feed: ChatActivityFeed): Router => {
  const router = Router();

  router.get('/activity', (req, res) => {
    openEventStream(req, res, (send, end) => feed.subscribe(send, end));
  });

  return router;
};
