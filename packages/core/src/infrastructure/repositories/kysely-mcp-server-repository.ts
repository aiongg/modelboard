import { McpAuth, McpScope, McpTransport } from '@modelboard/shared';
import type { McpServer, Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { McpServerRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

type Row = Database['mcp_servers'];

const toServer = (r: Row): McpServer => ({
  id: r.id,
  scope: McpScope.parse(JSON.parse(r.scope)),
  name: r.name,
  transport: McpTransport.parse(r.transport),
  command: r.command,
  args: JSON.parse(r.args) as McpServer['args'],
  url: r.url,
  env: JSON.parse(r.env) as McpServer['env'],
  headers: JSON.parse(r.headers) as McpServer['headers'],
  auth: McpAuth.parse(r.auth),
  oauthSecretId: r.oauth_secret_id,
  enabled: r.enabled !== 0,
  createdAt: r.created_at as Timestamp,
  updatedAt: r.updated_at as Timestamp,
});

export class KyselyMcpServerRepository implements McpServerRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<McpServer[]> {
    const rows = await this.db
      .selectFrom('mcp_servers')
      .selectAll()
      .orderBy('name')
      .orderBy('id')
      .execute();
    return rows.map(toServer);
  }

  async findById(id: string): Promise<McpServer | undefined> {
    const row = await this.db
      .selectFrom('mcp_servers')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toServer(row);
  }

  async upsert(s: McpServer): Promise<void> {
    const fields = {
      scope: JSON.stringify(s.scope),
      name: s.name,
      transport: s.transport,
      command: s.command,
      args: JSON.stringify(s.args),
      url: s.url,
      env: JSON.stringify(s.env),
      headers: JSON.stringify(s.headers),
      auth: s.auth,
      oauth_secret_id: s.oauthSecretId,
      enabled: s.enabled ? 1 : 0,
      updated_at: s.updatedAt,
    };
    await this.db
      .insertInto('mcp_servers')
      .values({ id: s.id, created_at: s.createdAt, ...fields })
      .onConflict((oc) => oc.column('id').doUpdateSet(fields))
      .execute();
  }

  async remove(id: string): Promise<void> {
    await this.db.deleteFrom('mcp_servers').where('id', '=', id).execute();
  }
}
