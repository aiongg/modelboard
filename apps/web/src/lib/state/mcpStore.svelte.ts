import type { McpServer, McpServerStatus, SecretMeta, SetMcpServerInput } from '@modelboard/shared';
import { nowTimestamp } from '../core/clock.ts';
import { buildMcpInput, mcpSecretName, planKey, type McpForm } from '../core/mcpForm.ts';
import { errorMessage } from '../ports/errors.ts';
import type { McpGateway } from '../ports/mcpGateway.ts';

/**
 * The MCP servers the owner has set up, the state of their last connection, and which of them
 * have a stored key. A key's value never reaches this store after it is sent. Saving shows the
 * change at once; a failed write reloads the list and rethrows for the form to show.
 */
export class McpStore {
  servers = $state.raw<readonly McpServer[]>([]);
  statuses = $state.raw<readonly McpServerStatus[]>([]);
  keys = $state.raw<readonly SecretMeta[]>([]);
  loaded = $state(false);
  error = $state<string | null>(null);

  readonly #gateway: McpGateway;
  readonly #newId: () => string;

  constructor(gateway: McpGateway, newId: () => string = () => crypto.randomUUID()) {
    this.#gateway = gateway;
    this.#newId = newId;
  }

  statusOf(serverId: string): McpServerStatus | undefined {
    return this.statuses.find((s) => s.serverId === serverId);
  }

  /** The stored key of a server, if it has one. */
  keyOf(serverId: string): SecretMeta | undefined {
    const name = mcpSecretName(serverId);
    return this.keys.find((k) => k.name === name);
  }

  async load(): Promise<void> {
    try {
      const [list, keys] = await Promise.all([
        this.#gateway.listServers(),
        this.#gateway.listKeys(),
      ]);
      this.servers = list.servers;
      this.statuses = list.statuses;
      this.keys = keys;
      this.error = null;
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loaded = true;
    }
  }

  /**
   * Saves a server from the form. `typedKey` is what the owner typed in the write-only key
   * field, empty when they left it alone. The key is stored first, so a saved server never
   * points at a key that is not there. Rejects with the reason the form should show.
   */
  async save(form: McpForm, typedKey: string): Promise<void> {
    const previous = this.servers.find((s) => s.id === form.id);
    const built = buildMcpInput(form, previous);
    if ('error' in built) throw new Error(built.error);
    const plan = planKey(form, typedKey, this.keyOf(form.id), this.#newId);
    if (plan.action === 'missing') throw new Error(plan.reason);

    this.#show(form.id, built.input, previous);
    try {
      if (plan.action === 'set') {
        await this.#gateway.setKey(plan.id, {
          projectId: null,
          name: mcpSecretName(form.id),
          kind: 'value',
          value: plan.value,
        });
      }
      await this.#gateway.setServer(form.id, built.input);
      if (plan.action === 'delete') await this.#gateway.removeKey(plan.id);
    } catch (error) {
      await this.load();
      throw error;
    }
    await this.load();
  }

  async setEnabled(server: McpServer, enabled: boolean): Promise<void> {
    const input: SetMcpServerInput = {
      scope: server.scope,
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      url: server.url,
      env: server.env,
      headers: server.headers,
      auth: server.auth,
      oauthSecretId: server.oauthSecretId,
      enabled,
    };
    this.#show(server.id, input, server);
    try {
      await this.#gateway.setServer(server.id, input);
    } catch (error) {
      await this.load();
      throw error;
    }
  }

  /** Starts the sign-in and returns the page to open. The server must be saved. */
  connectOAuth(id: string, returnTo: string): Promise<string> {
    return this.#gateway.connectOAuth(id, returnTo);
  }

  async disconnectOAuth(id: string): Promise<void> {
    try {
      await this.#gateway.disconnectOAuth(id);
    } finally {
      await this.load();
    }
  }

  /** Asks the host to connect again; the row reads "Checking…" until it answers. */
  async check(id: string): Promise<void> {
    this.statuses = [
      ...this.statuses.filter((s) => s.serverId !== id),
      { serverId: id, state: 'checking', message: null, checkedAt: nowTimestamp() },
    ];
    try {
      await this.#gateway.checkServer(id);
    } finally {
      await this.load();
    }
  }

  async remove(id: string): Promise<void> {
    const key = this.keyOf(id);
    this.servers = this.servers.filter((s) => s.id !== id);
    try {
      await this.#gateway.removeServer(id);
      if (key) await this.#gateway.removeKey(key.id);
    } catch (error) {
      await this.load();
      throw error;
    }
    await this.load();
  }

  /** Shows the write before the server answers. */
  #show(id: string, input: SetMcpServerInput, previous: McpServer | undefined): void {
    const now = nowTimestamp();
    const next: McpServer = { ...input, id, createdAt: previous?.createdAt ?? now, updatedAt: now };
    this.servers = previous
      ? this.servers.map((s) => (s.id === id ? next : s))
      : [...this.servers, next];
  }
}
