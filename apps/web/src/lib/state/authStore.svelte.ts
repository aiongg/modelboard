import type { AuthGateway } from '../ports/authGateway.ts';
import { errorMessage } from '../ports/errors.ts';

export type AuthState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'not_configured' }
  | { readonly kind: 'unauthenticated'; readonly error: string | null; readonly busy: boolean }
  | { readonly kind: 'authenticated' }
  | { readonly kind: 'failed'; readonly message: string };

/** Whether this browser holds a session. Any 401 from the api sends it back to the login. */
export class AuthStore {
  state = $state<AuthState>({ kind: 'checking' });

  readonly #gateway: AuthGateway;

  constructor(gateway: AuthGateway) {
    this.#gateway = gateway;
  }

  async check(): Promise<void> {
    this.state = { kind: 'checking' };
    try {
      const status = await this.#gateway.status();
      if (!status.configured) this.state = { kind: 'not_configured' };
      else if (status.authenticated) this.state = { kind: 'authenticated' };
      else this.state = { kind: 'unauthenticated', error: null, busy: false };
    } catch (error) {
      this.state = { kind: 'failed', message: errorMessage(error) };
    }
  }

  async login(password: string): Promise<void> {
    this.state = { kind: 'unauthenticated', error: null, busy: true };
    try {
      await this.#gateway.login(password);
      this.state = { kind: 'authenticated' };
    } catch (error) {
      this.state = { kind: 'unauthenticated', error: errorMessage(error), busy: false };
    }
  }

  async logout(): Promise<void> {
    await this.#gateway.logout();
    this.markSignedOut();
  }

  markSignedOut(): void {
    if (this.state.kind === 'unauthenticated') return;
    this.state = { kind: 'unauthenticated', error: null, busy: false };
  }
}
