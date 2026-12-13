import { PushSubscriptionInput } from '@modelboard/shared';
import type { PushDevice } from '../ports/pushGateway.ts';

const toInput = (subscription: PushSubscription): PushSubscriptionInput | null => {
  const parsed = PushSubscriptionInput.safeParse(subscription.toJSON());
  return parsed.success ? parsed.data : null;
};

/** The server key as the bytes `pushManager.subscribe` takes. */
const keyBytes = (publicKey: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

export const createBrowserPushDevice = (): PushDevice => {
  const available =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof PushManager !== 'undefined' &&
    typeof Notification !== 'undefined';
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const iosBrowser =
    /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const installed =
    typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches;

  const registration = async (): Promise<ServiceWorkerRegistration> =>
    navigator.serviceWorker.ready;

  return {
    available,
    installed,
    iosBrowser,
    permission: () => (available ? Notification.permission : 'denied'),
    async current() {
      if (!available) return null;
      const subscription = await (await registration()).pushManager.getSubscription();
      return subscription && toInput(subscription);
    },
    async subscribe(publicKey) {
      if ((await Notification.requestPermission()) !== 'granted') return null;
      const subscription = await (
        await registration()
      ).pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      });
      return toInput(subscription);
    },
    async unsubscribe() {
      if (!available) return null;
      const subscription = await (await registration()).pushManager.getSubscription();
      if (!subscription) return null;
      const { endpoint } = subscription;
      await subscription.unsubscribe();
      return endpoint;
    },
  };
};
