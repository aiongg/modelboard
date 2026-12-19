/**
 * `node migration-check.js <sqlite file>`: runs this release's migrations on a copy of the
 * database (`checkMigrations`). scripts/deploy-local.sh runs it before it restarts anything.
 * Exits 1 when they fail.
 */
import { resolve } from 'node:path';
import { checkMigrations } from '@modelboard/core';

const path = process.argv[2];
if (path === undefined) {
  console.error('usage: migration-check <sqlite file>');
  process.exit(2);
}
try {
  await checkMigrations(resolve(path));
  console.log('the migrations run on a copy of the database');
} catch (err) {
  console.error('the migrations fail on a copy of the database:', err);
  process.exit(1);
}
