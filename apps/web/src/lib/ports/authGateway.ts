import type { AuthStatusResponse } from '@modelboard/shared';

export interface AuthGateway {
  status(): Promise<AuthStatusResponse>;
  /** Rejects with a GatewayError on a wrong password (401) or while locked out (429). */
  login(password: string): Promise<void>;
  logout(): Promise<void>;
}
