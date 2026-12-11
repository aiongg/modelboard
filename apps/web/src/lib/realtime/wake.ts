/** Calls `fn` when the connection is likely back: the device is online again or the app is shown. */
export type OnWake = (fn: () => void) => () => void;

export const onWake: OnWake = (fn) => {
  // Absent under the Node test runner.
  if (typeof window === 'undefined') return () => undefined;
  const shown = () => {
    if (document.visibilityState === 'visible') fn();
  };
  window.addEventListener('online', fn);
  document.addEventListener('visibilitychange', shown);
  return () => {
    window.removeEventListener('online', fn);
    document.removeEventListener('visibilitychange', shown);
  };
};
