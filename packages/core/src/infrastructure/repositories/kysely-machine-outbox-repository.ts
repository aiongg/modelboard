import type { Kysely } from 'kysely';
import type { MachineOutboxRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

export class KyselyMachineOutboxRepository implements MachineOutboxRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async appliedSeq(machineId: string): Promise<number> {
    const row = await this.db
      .selectFrom('machine_outbox')
      .select('applied_seq')
      .where('machine_id', '=', machineId)
      .executeTakeFirst();
    return row?.applied_seq ?? 0;
  }

  async setAppliedSeq(machineId: string, seq: number): Promise<void> {
    await this.db
      .insertInto('machine_outbox')
      .values({ machine_id: machineId, applied_seq: seq })
      .onConflict((oc) => oc.column('machine_id').doUpdateSet({ applied_seq: seq }))
      .execute();
  }
}
