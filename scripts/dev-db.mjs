// Local-only Postgres for machines without Docker. Not used in CI/production.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';

const dir = process.env.DEV_DB_DIR ?? '.devdb';
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'fin', password: 'fin', port: 5432, persistent: true });
if (!existsSync(`${dir}/PG_VERSION`)) await pg.initialise();
await pg.start();
try { await pg.createDatabase('fin'); } catch { /* exists */ }
console.log('dev postgres ready on 5432');
const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
