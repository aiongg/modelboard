import type { Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { PushRepository, StoredPushSubscription, VapidKeys } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

/** The settings row holding the VAPID keys; not part of `Settings`, so no API returns it. */
const VAPID_KEY = 'push_vapid';

const toStored = (r: Database['push_subscriptions']): StoredPushSubscription => ({
  endpoint: r.endpoint,
  p256dh: r.p256dh,
  auth: r.auth,
  createdAt: r.created_at as Timestamp,
});

export class KyselyPushRepository implements PushRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<StoredPushSubscription[]> {
    const rows = await this.db.selectFrom('push_subscriptions').selectAll().execute();
    return rows.map(toStored);
  }

  async findByEndpoint(endpoint: string): Promise<StoredPushSubscription | undefined> {
    const row = await this.db
      .selectFrom('push_subscriptions')
      .selectAll()
      .where('endpoint', '=', endpoint)
      .executeTakeFirst();
    return row && toStored(row);
  }

  async save(s: StoredPushSubscription): Promise<void> {
    await this.db
      .insertInto('push_subscriptions')
      .values({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, created_at: s.createdAt })
      .onConflict((oc) => oc.column('endpoint').doUpdateSet({ p256dh: s.p256dh, auth: s.auth }))
      .execute();
  }

  async remove(endpoint: string): Promise<void> {
    await this.db.deleteFrom('push_subscriptions').where('endpoint', '=', endpoint).execute();
  }

  async getVapid(): Promise<VapidKeys | undefined> {
    const row = await this.db
      .selectFrom('settings')
      .select('value')
      .where('key', '=', VAPID_KEY)
      .executeTakeFirst();
    if (!row) return undefined;
    const parsed = JSON.parse(row.value) as Partial<VapidKeys>;
    return typeof parsed.publicKey === 'string' && typeof parsed.privateKey === 'string'
      ? { publicKey: parsed.publicKey, privateKey: parsed.privateKey }
      : undefined;
  }

  async saveVapidIfAbsent(keys: VapidKeys): Promise<VapidKeys> {
    await this.db
      .insertInto('settings')
      .values({ key: VAPID_KEY, value: JSON.stringify(keys) })
      .onConflict((oc) => oc.column('key').doNothing())
      .execute();
    return (await this.getVapid()) ?? keys;
  }
}
