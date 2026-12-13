import { apiPaths, PushKeyResponse } from '@modelboard/shared';
import type { PushGateway } from '../ports/pushGateway.ts';
import type { HttpClient } from './httpClient.ts';

// `.on(null)`: a subscription belongs to the instance the browser is open on.
export const createHttpPushGateway = (http: HttpClient): PushGateway => ({
  async publicKey() {
    return (await http.on(null).get(apiPaths.pushKey(), PushKeyResponse)).publicKey;
  },
  subscribe(subscription) {
    return http.on(null).postEmpty(apiPaths.pushSubscriptions(), subscription);
  },
  unsubscribe(endpoint) {
    return http.on(null).delete(apiPaths.pushSubscriptions(), { endpoint });
  },
  sendTest(endpoint) {
    return http.on(null).postEmpty(apiPaths.pushTest(), { endpoint });
  },
});
