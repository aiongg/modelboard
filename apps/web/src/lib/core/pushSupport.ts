export interface PushEnvironment {
  /** The browser has a service worker, push manager and notifications. */
  available: boolean;
  installed: boolean;
  iosBrowser: boolean;
  permission: NotificationPermission;
}

/** Why this device cannot turn notifications on, in one sentence; null when it can. */
export const pushBlocker = (env: PushEnvironment): string | null => {
  if (env.iosBrowser && !env.installed) {
    return 'On iPhone and iPad, notifications work only in the installed app: use Share, then Add to Home Screen, and open Modelboard from there.';
  }
  if (!env.available) return 'This browser does not support push notifications.';
  if (env.permission === 'denied') {
    return 'Notifications are blocked for this site. Allow them in the browser settings, then try again.';
  }
  return null;
};
