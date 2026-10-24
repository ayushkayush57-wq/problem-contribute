import { execSync } from 'node:child_process';
import { Client } from 'pg';

/** Creates the test DB if missing and applies all migrations. Never touches non-test DB names. */
export default async function globalSetup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://fin:fin@localhost:5432/fin_test';
  const dbName = new URL(url).pathname.slice(1);
  if (!/_test$/.test(dbName))
    throw new Error(`Refusing to run tests on non-test database "${dbName}"`);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  const exists = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) await c.query(`CREATE DATABASE "${dbName}"`);
  await c.end();
  execSync('pnpm exec prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
