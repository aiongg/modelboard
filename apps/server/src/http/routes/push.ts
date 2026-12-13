import type { PushUseCases } from '@modelboard/core';
import { NotFoundError } from '@modelboard/core';
import type { PushKeyResponse, PushPayload } from '@modelboard/shared';
import { PushEndpointInput, PushSubscriptionInput } from '@modelboard/shared';
import { Router } from 'express';
import type { PushNotifier } from '../../push/notifier.ts';
import { ApiHttpError } from '../errors.ts';
import { parseWith } from '../validate.ts';

/** Mounted at /api/push. Never returns the private key. */
export const pushRouter = (push: PushUseCases, notifier: PushNotifier): Router => {
  const router = Router();

  router.get('/key', async (_req, res) => {
    const response: PushKeyResponse = { publicKey: await push.publicKey() };
    res.json(response);
  });

  router.post('/subscriptions', async (req, res) => {
    await push.subscribe(parseWith(PushSubscriptionInput, req.body));
    res.status(204).end();
  });

  router.delete('/subscriptions', async (req, res) => {
    await push.unsubscribe(parseWith(PushEndpointInput, req.body).endpoint);
    res.status(204).end();
  });

  /** Sends a sample notification to one subscribed device. */
  router.post('/test', async (req, res) => {
    const { endpoint } = parseWith(PushEndpointInput, req.body);
    const sub = await push.find(endpoint);
    if (!sub) throw new NotFoundError('push subscription', 'this device');
    const payload: PushPayload = {
      title: 'Modelboard',
      body: 'Notifications are on for this device.',
      tag: 'test',
      url: '/',
    };
    if (!(await notifier.sendTo(sub, JSON.stringify(payload)))) {
      throw new ApiHttpError('unavailable', 'The push service did not accept the notification');
    }
    res.status(204).end();
  });

  return router;
};
