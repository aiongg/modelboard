import { apiPaths, AuthStatusResponse } from '@modelboard/shared';
import type { AuthGateway } from '../ports/authGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpAuthGateway = (http: HttpClient): AuthGateway => ({
  status: () => http.get(apiPaths.authStatus(), AuthStatusResponse),
  login: (password) => http.postEmpty(apiPaths.login(), { password }),
  logout: () => http.postEmpty(apiPaths.logout()),
});
