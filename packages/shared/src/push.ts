import { z } from 'zod';

const Base64Url = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(256);

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export const PushSubscriptionInput = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2_048),
  keys: z.object({ p256dh: Base64Url, auth: Base64Url }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

export const PushEndpointInput = z.object({ endpoint: z.url().max(2_048) });
export type PushEndpointInput = z.infer<typeof PushEndpointInput>;

/** The server's VAPID public key, which a browser subscribes with. */
export const PushKeyResponse = z.object({ publicKey: z.string() });
export type PushKeyResponse = z.infer<typeof PushKeyResponse>;

/** What a notification carries; the service worker shows it and opens `/t/<taskId>` on a click. */
export const PushPayload = z.object({
  title: z.string(),
  body: z.string(),
  /** Notifications with the same tag replace each other. */
  tag: z.string(),
  /** Where a click goes. */
  url: z.string(),
});
export type PushPayload = z.infer<typeof PushPayload>;
