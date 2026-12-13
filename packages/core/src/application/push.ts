import { generateKeyPairSync } from 'node:crypto';
import type { PushSubscriptionInput } from '@modelboard/shared';
import type { StoredPushSubscription, VapidKeys } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

const generateVapidKeys = (): VapidKeys => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  if (!jwk.x || !jwk.y || !jwk.d) throw new Error('Could not generate a VAPID key pair');
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
  return { publicKey: point.toString('base64url'), privateKey: jwk.d };
};

export const makePushUseCases = ({ repos, clock }: CoreDeps) => {
  /** The key pair, generated on first use. Only the push sender may call this: it holds the private key. */
  const vapidKeys = async (): Promise<VapidKeys> =>
    (await repos.push.getVapid()) ?? repos.push.saveVapidIfAbsent(generateVapidKeys());

  return {
    vapidKeys,
    publicKey: async (): Promise<string> => (await vapidKeys()).publicKey,
    subscribe: (input: PushSubscriptionInput): Promise<void> =>
      repos.push.save({
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        createdAt: clock.now(),
      }),
    unsubscribe: (endpoint: string): Promise<void> => repos.push.remove(endpoint),
    find: (endpoint: string): Promise<StoredPushSubscription | undefined> =>
      repos.push.findByEndpoint(endpoint),
    list: (): Promise<StoredPushSubscription[]> => repos.push.list(),
  };
};

export type PushUseCases = ReturnType<typeof makePushUseCases>;
