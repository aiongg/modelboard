import { McpServerState } from '@modelboard/shared';
import type { McpServerStatus, Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { McpServerStatusRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

type Row = Database['mcp_server_status'];

const toStatus = (r: Row): McpServerStatus => ({
  serverId: r.server_id,
  state: McpServerState.parse(r.state),
  message: r.message,
  checkedAt: r.checked_at as Timestamp,
});

export class KyselyMcpServerStatusRepository implements McpServerStatusRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<McpServerStatus[]> {
    const rows = await this.db
      .selectFrom('mcp_server_status')
      .selectAll()
      .orderBy('server_id')
      .execute();
    return rows.map(toStatus);
  }

  async find(serverId: string): Promise<McpServerStatus | undefined> {
    const row = await this.db
      .selectFrom('mcp_server_status')
      .selectAll()
      .where('server_id', '=', serverId)
      .executeTakeFirst();
    return row && toStatus(row);
  }

  async set(s: McpServerStatus): Promise<void> {
    const fields = { state: s.state, message: s.message, checked_at: s.checkedAt };
    await this.db
      .insertInto('mcp_server_status')
      .values({ server_id: s.serverId, ...fields })
      .onConflict((oc) => oc.column('server_id').doUpdateSet(fields))
      .execute();
  }
}
