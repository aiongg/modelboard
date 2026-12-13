import type { PushSubscriptionInput } from '@modelboard/shared';

/** This instance's Web Push endpoints. */
export interface PushGateway {
  /** The server's VAPID public key (base64url), which a browser subscribes with. */
  publicKey(): Promise<string>;
  subscribe(subscription: PushSubscriptionInput): Promise<void>;
  unsubscribe(endpoint: string): Promise<void>;
  /** Sends a sample notification to the device with this endpoint. */
  sendTest(endpoint: string): Promise<void>;
}

/** The browser's side of Web Push: the service worker's push manager and the permission. */
export interface PushDevice {
  /** Whether this browser can receive pushes at all (iOS: only the installed PWA can). */
  readonly available: boolean;
  /** Whether the page runs as an installed app (home screen). */
  readonly installed: boolean;
  readonly iosBrowser: boolean;
  permission(): NotificationPermission;
  /** This device's subscription, if it has one. */
  current(): Promise<PushSubscriptionInput | null>;
  /** Asks for permission if needed, then subscribes; null when the owner refuses. */
  subscribe(publicKey: string): Promise<PushSubscriptionInput | null>;
  /** Drops this device's subscription; returns its endpoint, or null if it had none. */
  unsubscribe(): Promise<string | null>;
}
