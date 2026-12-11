import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Chat content is read from Claude's session files. The database keeps only what the files lack:
 * the session list per agent and "marks" (user messages, permission requests, turn results,
 * notices), each anchored after the entry it follows. Content rows in `agent_entries` stay until
 * the host prunes them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('agent_sessions')
    .addColumn('agent_id', 'text', (c) => c.notNull().references('agents.id').onDelete('cascade'))
    .addColumn('ordinal', 'integer', (c) => c.notNull())
    .addColumn('claude_session_id', 'text', (c) => c.notNull())
    .addColumn('config_dir', 'text')
    .addColumn('created_at', 'text', (c) => c.notNull())
    .addPrimaryKeyConstraint('agent_sessions_pk', ['agent_id', 'ordinal'])
    .addUniqueConstraint('agent_sessions_agent_id_claude_session_id', [
      'agent_id',
      'claude_session_id',
    ])
    .execute();

  await db.schema
    .createTable('agent_marks')
    .addColumn('id', 'text', (c) => c.primaryKey())
    .addColumn('agent_id', 'text', (c) => c.notNull().references('agents.id').onDelete('cascade'))
    .addColumn('seq', 'integer', (c) => c.notNull())
    .addColumn('kind', 'text', (c) => c.notNull())
    .addColumn('session_ordinal', 'integer')
    .addColumn('after_entry_id', 'text')
    .addColumn('claude_uuid', 'text')
    .addColumn('block_index', 'integer')
    .addColumn('data', 'text', (c) => c.notNull())
    .addColumn('created_at', 'text', (c) => c.notNull())
    .addUniqueConstraint('agent_marks_agent_id_seq', ['agent_id', 'seq'])
    .execute();
  await db.schema
    .createIndex('agent_marks_agent_id_claude_uuid')
    .on('agent_marks')
    .columns(['agent_id', 'claude_uuid'])
    .execute();

  await sql`
    insert into agent_sessions (agent_id, ordinal, claude_session_id, config_dir, created_at)
    select id, 1, claude_session_id, null, created_at from agents where claude_session_id is not null
  `.execute(db);

  await sql`
    insert into agent_marks (id, agent_id, seq, kind, session_ordinal, after_entry_id, data, created_at)
    select m.id, m.agent_id, m.seq, m.kind,
      (select 1 from agent_sessions s where s.agent_id = m.agent_id and s.ordinal = 1),
      (select c.id from agent_entries c
         where c.agent_id = m.agent_id and c.seq < m.seq
           and c.kind not in ('user_message', 'permission_request', 'turn_result', 'notice')
           and json_extract(c.data, '$.parentToolUseId') is null
         order by c.seq desc limit 1),
      m.data, m.created_at
    from agent_entries m
    where m.kind in ('user_message', 'permission_request', 'turn_result', 'notice')
  `.execute(db);

  await sql`
    delete from agent_entries
    where kind in ('user_message', 'permission_request', 'turn_result', 'notice')
  `.execute(db);
}

export function down(): Promise<void> {
  return Promise.reject(new Error('0006_transcript_marks cannot be reverted: metadata moved'));
}
