import { DEFAULT_SETTINGS, Settings } from '@modelboard/shared';
import type { Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { SettingsRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

const KEYS = Object.keys(Settings.shape) as (keyof Settings)[];

/** One-time jobs share the table under their own keys, which `get` never reads. */
const jobKey = (name: string): string => `job:${name}`;

/** One row per setting, so adding a setting needs no migration. */
export class KyselySettingsRepository implements SettingsRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async get(): Promise<Settings> {
    const rows = await this.db.selectFrom('settings').selectAll().execute();
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const key of KEYS) {
      const raw = stored.get(key);
      if (raw === undefined) continue;
      // A value that no longer fits its schema falls back to the default.
      const parsed = Settings.shape[key].safeParse(JSON.parse(raw));
      if (parsed.success) settings[key] = parsed.data;
    }
    return Settings.parse(settings);
  }

  async save(settings: Settings): Promise<void> {
    await this.db
      .insertInto('settings')
      .values(KEYS.map((key) => ({ key, value: JSON.stringify(settings[key]) })))
      .onConflict((oc) =>
        oc.column('key').doUpdateSet((eb) => ({ value: eb.ref('excluded.value') })),
      )
      .execute();
  }

  async jobDone(name: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('settings')
      .select('key')
      .where('key', '=', jobKey(name))
      .executeTakeFirst();
    return row !== undefined;
  }

  async markJobDone(name: string, at: Timestamp): Promise<void> {
    await this.db
      .insertInto('settings')
      .values({ key: jobKey(name), value: JSON.stringify({ at }) })
      .onConflict((oc) => oc.column('key').doNothing())
      .execute();
  }
}
