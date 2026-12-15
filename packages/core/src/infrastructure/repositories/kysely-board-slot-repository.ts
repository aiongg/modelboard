import { BoardSlot } from '@modelboard/shared';
import type { BoardSlotRef } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { BoardSlotRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

/** The kinds this release reads; rows of others are kept as they are. */
const KINDS = ['task', 'chat'];

export class KyselyBoardSlotRepository implements BoardSlotRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<BoardSlot[]> {
    const rows = await this.db
      .selectFrom('board_slots')
      .selectAll()
      .orderBy('slot_index')
      .execute();
    // A slot of a kind a later release added reads as empty.
    return rows.flatMap((row) => {
      const parsed = BoardSlot.safeParse({
        index: row.slot_index,
        ref: { kind: row.kind, id: row.ref_id, machine: row.machine_id },
      });
      return parsed.success ? [parsed.data] : [];
    });
  }

  async reservedIndexes(): Promise<Set<number>> {
    const rows = await this.db.selectFrom('board_slots').selectAll().execute();
    const readable = new Set((await this.list()).map((s) => s.index));
    return new Set(rows.map((r) => r.slot_index).filter((i) => !readable.has(i)));
  }

  async replaceAll(slots: readonly BoardSlot[]): Promise<void> {
    await this.db.deleteFrom('board_slots').where('kind', 'in', KINDS).execute();
    if (slots.length === 0) return;
    await this.db
      .insertInto('board_slots')
      .values(
        slots.map((s) => ({
          slot_index: s.index,
          kind: s.ref.kind,
          ref_id: s.ref.id,
          machine_id: s.ref.machine,
        })),
      )
      .execute();
  }

  async remove(refs: readonly BoardSlotRef[]): Promise<number> {
    if (refs.length === 0) return 0;
    const [result] = await this.db
      .deleteFrom('board_slots')
      .where((eb) =>
        eb.or(
          refs.map((r) =>
            eb.and([
              eb('kind', '=', r.kind),
              eb('ref_id', '=', r.id),
              r.machine === null ? eb('machine_id', 'is', null) : eb('machine_id', '=', r.machine),
            ]),
          ),
        ),
      )
      .execute();
    return Number(result?.numDeletedRows ?? 0);
  }

  async clearMachine(machineId: string): Promise<void> {
    await this.db
      .updateTable('board_slots')
      .set({ machine_id: null })
      .where('machine_id', '=', machineId)
      .execute();
  }
}
