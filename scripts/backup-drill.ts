/**
 * Logical backup -> restore drill. Proves, on a real database, that:
 *   1. every table can be exported and re-imported into a database built ONLY from the migrations,
 *   2. row counts and money totals survive,
 *   3. the tamper-evident audit chain still verifies after restore.
 *
 * This is a DRILL for dev/CI/staging. Production recovery should use the managed service's snapshots + PITR
 * (see docs/operations/DISASTER_RECOVERY.md); this script does not replace them.
 * Needs a superuser connection (it disables FK triggers while loading, like pg_restore --disable-triggers).
 */
import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Client } from 'pg';
import { from as copyFrom, to as copyTo } from 'pg-copy-streams';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { validateEnv } from '../src/config/env';
import { AuditService } from '../src/modules/audit/audit.service';

const SRC = process.env.DATABASE_URL;
if (!SRC) throw new Error('DATABASE_URL (source) is required');
if (process.env.NODE_ENV === 'production') throw new Error('refusing to run the drill against production');

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

async function main(): Promise<void> {
  const srcName = new URL(SRC!).pathname.slice(1);
  const dstName = `${srcName}_restore_${randomBytes(3).toString('hex')}`;
  const dir = join('.backup-drill', dstName);
  mkdirSync(dir, { recursive: true });
  const started = Date.now();

  const src = new Client({ connectionString: SRC });
  await src.connect();
  const tables = (await src.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`)).rows.map((r) => r.tablename);

  // 1. dump (repeatable-read snapshot so all tables are mutually consistent)
  await src.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const manifest: Record<string, { rows: number; bytes: number; sha256: string }> = {};
  for (const t of tables) {
    const file = join(dir, `${t}.bin`);
    const hash = createHash('sha256');
    const out = createWriteStream(file);
    const stream = src.query(copyTo(`COPY "${t}" TO STDOUT (FORMAT binary)`));
    stream.on('data', (d: Buffer) => hash.update(d));
    await pipeline(stream, out);
    const rows = Number((await src.query(`SELECT count(*) FROM "${t}"`)).rows[0].count);
    manifest[t] = { rows, bytes: out.bytesWritten, sha256: hash.digest('hex') };
  }
  const ledgerSrc = (await src.query(`SELECT coalesce(sum(amount_minor),0)::text AS s FROM commission_ledger`)).rows[0].s as string;
  await src.query('COMMIT');
  await src.end();
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ takenAt: new Date().toISOString(), source: srcName, tables: manifest }, null, 2));

  // 2. fresh database from migrations only
  const admin = new Client({ connectionString: withDb(SRC!, 'postgres') });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dstName}"`);
  const dstUrl = withDb(SRC!, dstName);
  execSync('pnpm exec prisma migrate deploy', { env: { ...process.env, DATABASE_URL: dstUrl }, stdio: 'pipe' });

  // 3. restore
  const dst = new Client({ connectionString: dstUrl });
  await dst.connect();
  await dst.query('SET session_replication_role = replica');
  for (const t of tables) {
    const stream = dst.query(copyFrom(`COPY "${t}" FROM STDIN (FORMAT binary)`));
    await pipeline(createReadStream(join(dir, `${t}.bin`)), stream);
  }
  await dst.query('SET session_replication_role = DEFAULT');
  // sequences are not part of COPY: advance them past the restored ids
  const seqs = await dst.query<{ t: string; c: string; seq: string }>(`SELECT c.table_name AS t, c.column_name AS c, pg_get_serial_sequence('"' || c.table_name || '"', c.column_name) AS seq FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.column_default LIKE 'nextval%'`);
  for (const s of seqs.rows) if (s.seq) await dst.query(`SELECT setval('${s.seq}', GREATEST((SELECT coalesce(max("${s.c}"),0) FROM "${s.t}"), 1))`);

  // 4. verify
  const problems: string[] = [];
  for (const t of tables) {
    const n = Number((await dst.query(`SELECT count(*) FROM "${t}"`)).rows[0].count);
    if (n !== manifest[t]!.rows) problems.push(`row count mismatch in ${t}: source ${manifest[t]!.rows}, restored ${n}`);
  }
  const ledgerDst = (await dst.query(`SELECT coalesce(sum(amount_minor),0)::text AS s FROM commission_ledger`)).rows[0].s as string;
  if (ledgerDst !== ledgerSrc) problems.push(`ledger total mismatch: ${ledgerSrc} vs ${ledgerDst}`);
  const fkBad = await dst.query(`SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE contype = 'f' AND NOT convalidated`);
  if (fkBad.rowCount) problems.push(`unvalidated foreign keys: ${fkBad.rows.map((r) => r.conname).join(', ')}`);
  await dst.end();

  const env = validateEnv({ DATABASE_URL: dstUrl, JWT_SECRET: 'x'.repeat(40), ENCRYPTION_KEY: Buffer.alloc(32).toString('base64') });
  const prisma = new PrismaService(env);
  const chain = await new AuditService(prisma).verifyChain();
  if (!chain.ok) problems.push(`audit chain broken at id ${chain.brokenAtId}`);
  await prisma.onModuleDestroy();

  if (!process.env.KEEP) {
    await admin.query(`DROP DATABASE "${dstName}" WITH (FORCE)`);
    rmSync(dir, { recursive: true, force: true });
  }
  await admin.end();

  const totalRows = Object.values(manifest).reduce((a, m) => a + m.rows, 0);
  const totalBytes = Object.values(manifest).reduce((a, m) => a + m.bytes, 0);
  console.log(JSON.stringify({ ok: problems.length === 0, tables: tables.length, rows: totalRows, dumpBytes: totalBytes, auditEntriesVerified: chain.checked, ledgerTotalMinor: ledgerSrc, seconds: Math.round((Date.now() - started) / 100) / 10, problems }, null, 2));
  if (problems.length) process.exit(1);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
