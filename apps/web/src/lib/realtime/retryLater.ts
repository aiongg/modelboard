import { reconnectDelay } from '../core/backoff.ts';
import { onWake } from './wake.ts';

/** Runs `retry` once: after the backoff for `attempt`, or sooner on wake. Returns a cancel. */
export const retryLater = (retry: () => void, attempt: number): (() => void) => {
  const cancel = () => {
    clearTimeout(timer);
    stopListening();
  };
  const run = () => {
    cancel();
    retry();
  };
  const timer = setTimeout(run, reconnectDelay(attempt));
  const stopListening = onWake(run);
  return cancel;
};
