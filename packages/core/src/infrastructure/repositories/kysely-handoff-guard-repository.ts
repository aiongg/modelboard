import { InternalMessageInput } from '@modelboard/shared';
import type { AgentId, MessageId, Timestamp } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import { HandoffGuardState } from '../../domain/handoff-guard.ts';
import type { HandoffGuardRow, HeldMessage } from '../../domain/handoff-guard.ts';
import type { HandoffGuardRepository } from '../../domain/ports.ts';
import type { Database, HandoffGuardsTable } from '../db/schema.ts';

const toRow = (row: Selectable<HandoffGuardsTable>): HandoffGuardRow => ({
  agentId: row.agent_id as AgentId,
  settled: row.settled === 1,
  state: HandoffGuardState.parse(JSON.parse(row.state)),
});

export class KyselyHandoffGuardRepository implements HandoffGuardRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async find(agentId: AgentId): Promise<HandoffGuardRow | undefined> {
    const row = await this.db
      .selectFrom('handoff_guards')
      .selectAll()
      .where('agent_id', '=', agentId)
      .executeTakeFirst();
    return row && toRow(row);
  }

  async listUnsettled(): Promise<AgentId[]> {
    const rows = await this.db
      .selectFrom('handoff_guards')
      .select('agent_id')
      .where('settled', '=', 0)
      .union(this.db.selectFrom('held_messages').select('agent_id'))
      .execute();
    return rows.map((r) => r.agent_id as AgentId);
  }

  async save({ agentId, settled, state }: HandoffGuardRow): Promise<void> {
    const values = { settled: settled ? 1 : 0, state: JSON.stringify(state) };
    await this.db
      .insertInto('handoff_guards')
      .values({ agent_id: agentId, ...values })
      .onConflict((oc) => oc.column('agent_id').doUpdateSet(values))
      .execute();
  }

  async remove(agentId: AgentId): Promise<void> {
    await this.db.deleteFrom('handoff_guards').where('agent_id', '=', agentId).execute();
  }

  async hold({ agentId, input }: HeldMessage, at: Timestamp): Promise<void> {
    await this.db
      .insertInto('held_messages')
      .values({
        id: input.messageId,
        agent_id: agentId,
        position: (await this.#positions(agentId)).last + 1,
        input: JSON.stringify(input),
        created_at: at,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
  }

  async holdFirst(
    agentId: AgentId,
    inputs: readonly InternalMessageInput[],
    at: Timestamp,
  ): Promise<void> {
    if (inputs.length === 0) return;
    const start = (await this.#positions(agentId)).first - inputs.length;
    await this.db
      .insertInto('held_messages')
      .values(
        inputs.map((input, i) => ({
          id: input.messageId,
          agent_id: agentId,
          position: start + i,
          input: JSON.stringify(input),
          created_at: at,
        })),
      )
      .onConflict((oc) =>
        oc.column('id').doUpdateSet((eb) => ({ position: eb.ref('excluded.position') })),
      )
      .execute();
  }

  async listHeld(agentId: AgentId): Promise<InternalMessageInput[]> {
    const rows = await this.db
      .selectFrom('held_messages')
      .select('input')
      .where('agent_id', '=', agentId)
      .orderBy('position')
      .execute();
    return rows.map((r) => InternalMessageInput.parse(JSON.parse(r.input)));
  }

  async moveHeld(from: AgentId, to: AgentId): Promise<void> {
    const [{ last }, { first }] = await Promise.all([this.#positions(to), this.#positions(from)]);
    await this.db
      .updateTable('held_messages')
      .set((eb) => ({ agent_id: to, position: eb('position', '+', last + 1 - first) }))
      .where('agent_id', '=', from)
      .execute();
  }

  async release(messageId: MessageId): Promise<void> {
    await this.db.deleteFrom('held_messages').where('id', '=', messageId).execute();
  }

  /** Of the messages held for the agent; without any, the next one gets position 1. */
  async #positions(agentId: AgentId): Promise<{ first: number; last: number }> {
    const row = await this.db
      .selectFrom('held_messages')
      .select((eb) => [eb.fn.min('position').as('first'), eb.fn.max('position').as('last')])
      .where('agent_id', '=', agentId)
      .executeTakeFirst();
    return { first: row?.first ?? 1, last: row?.last ?? 0 };
  }
}
