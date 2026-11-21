/**
 * Re-encrypts every encrypted column under the CURRENT key (ENCRYPTION_KEY / ENCRYPTION_KEY_ID).
 *
 * Procedure (see docs/operations/RUNBOOKS.md "Encryption key rotation"):
 *   1. Generate a new key. Set ENCRYPTION_KEY=<new>, ENCRYPTION_KEY_ID=<new id>,
 *      ENCRYPTION_KEYS_RETIRED=<old id>:<old key>. Deploy: new writes use the new key, old data still reads.
 *   2. Run `pnpm rotate-keys --dry-run`, then `pnpm rotate-keys`. Resumable and idempotent.
 *   3. The tool verifies that nothing still depends on a retired key. Only then remove the retired key.
 *
 * Exit code is non-zero if any value could not be re-encrypted or verification finds leftovers.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';

interface Target {
  table: string;
  column: string;
  idColumn?: string;
}

/** Every column that stores output of CryptoService.encrypt(). Keep in sync when adding encrypted fields (a test enforces it). */
export const ENCRYPTED_COLUMNS: Target[] = [
  { table: 'customers', column: 'phone_encrypted' },
  { table: 'customers', column: 'email_encrypted' },
  { table: 'leads', column: 'phone_encrypted' },
  { table: 'leads', column: 'email_encrypted' },
  { table: 'apply_identities', column: 'name_encrypted' },
  { table: 'apply_identities', column: 'email_encrypted' },
  { table: 'mfa_factors', column: 'secret_encrypted' },
  { table: 'partner_integrations', column: 'webhook_secret_encrypted' },
  { table: 'payout_profiles', column: 'details_encrypted' },
  { table: 'notification_logs', column: 'to_encrypted' },
  { table: 'notification_logs', column: 'vars_encrypted' },
  { table: 'eligibility_requests', column: 'inputs_encrypted' },
  { table: 'insurance_quote_requests', column: 'inputs_encrypted' },
  { table: 'loan_application_drafts', column: 'draft_encrypted' },
  { table: 'credit_reports', column: 'payload_encrypted' },
  { table: 'kyc_records', column: 'payload_encrypted' },
  { table: 'callback_requests', column: 'phone_encrypted' },
  { table: 'account_aggregator_consents', column: 'handle_encrypted' },
  { table: 'push_subscriptions', column: 'keys_encrypted' },
  // PRD wave 2
  { table: 'customer_vault_documents', column: 'storage_ref_encrypted' },
  { table: 'customer_vault_documents', column: 'filename_encrypted' },
  { table: 'document_extractions', column: 'fields_encrypted' },
  { table: 'co_applicants', column: 'full_name_encrypted' },
  { table: 'co_applicants', column: 'phone_encrypted' },
  { table: 'co_applicants', column: 'email_encrypted' },
  { table: 'co_applicants', column: 'pan_encrypted' },
  { table: 'employer_verifications', column: 'contact_encrypted' },
  { table: 'complaints', column: 'body_encrypted' },
  { table: 'complaints', column: 'contact_encrypted' },
  { table: 'customer_policies', column: 'policy_number_encrypted' },
  { table: 'customer_loans', column: 'account_ref_encrypted' },
  // Not listed: complaint_events.note_encrypted and chat_messages.content_encrypted live on append-only tables
  // (UPDATE is blocked by trigger); old key versions stay decryptable until the rows are retention-purged.
];

const BATCH = 500;

export async function rotateAll(
  prisma: PrismaService,
  crypto: CryptoService,
  opts: { dryRun: boolean },
) {
  const report: {
    table: string;
    column: string;
    scanned: number;
    needed: number;
    rotated: number;
    failed: number;
    tombstones: number;
  }[] = [];
  for (const t of ENCRYPTED_COLUMNS) {
    const r = {
      table: t.table,
      column: t.column,
      scanned: 0,
      needed: 0,
      rotated: 0,
      failed: 0,
      tombstones: 0,
    };
    let last = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await prisma.$queryRawUnsafe<{ id: string; v: string | null }[]>(
        `SELECT id::text AS id, ${t.column} AS v FROM ${t.table} WHERE id > $1::uuid AND ${t.column} IS NOT NULL ORDER BY id LIMIT ${BATCH}`,
        last,
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        last = row.id;
        r.scanned++;
        const v = row.v!;
        if (!/^v[12]\./.test(v)) {
          r.tombstones++;
          continue;
        } // e.g. 'deleted' markers from privacy erasure
        if (!crypto.needsRotation(v)) continue;
        r.needed++;
        if (opts.dryRun) continue;
        try {
          const fresh = crypto.rotate(v);
          // compare-and-set: a concurrent writer that already stored a newer value wins
          const n = await prisma.$executeRawUnsafe(
            `UPDATE ${t.table} SET ${t.column} = $1 WHERE id = $2::uuid AND ${t.column} = $3`,
            fresh,
            row.id,
            v,
          );
          if (n === 1) r.rotated++;
        } catch {
          r.failed++;
        }
      }
    }
    report.push(r);
  }
  return report;
}

/** Counts values still readable only through a retired key. Zero means the retired keys can be deleted. */
export async function verifyClean(prisma: PrismaService, crypto: CryptoService): Promise<number> {
  let left = 0;
  for (const t of ENCRYPTED_COLUMNS) {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*)::bigint AS n FROM ${t.table} WHERE ${t.column} ~ '^v[12]\\.' AND ${t.column} NOT LIKE $1`,
      `v2.${crypto.currentId}.%`,
    );
    left += Number(rows[0]?.n ?? 0);
  }
  return left;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const prisma = app.get(PrismaService);
  const crypto = app.get(CryptoService);
  console.log(
    `current key: ${crypto.currentId}; retired keys loaded: [${crypto.retiredKeyIds.join(', ')}]${dryRun ? ' (dry run)' : ''}`,
  );
  const report = await rotateAll(prisma, crypto, { dryRun });
  console.table(report);
  const failed = report.reduce((a, r) => a + r.failed, 0);
  const left = dryRun
    ? report.reduce((a, r) => a + r.needed, 0)
    : await verifyClean(prisma, crypto);
  if (!dryRun)
    await app
      .get(AuditService)
      .record({
        actorType: 'SYSTEM',
        action: 'encryption.keys_rotated',
        metadata: {
          currentKeyId: crypto.currentId,
          rotated: report.reduce((a, r) => a + r.rotated, 0),
          failed,
          remaining: left,
        },
      });
  console.log(
    dryRun
      ? `${left} values would be re-encrypted`
      : left === 0 && failed === 0
        ? 'CLEAN: nothing depends on a retired key. You may remove ENCRYPTION_KEYS_RETIRED.'
        : `NOT CLEAN: ${left} values remain on old keys, ${failed} failures`,
  );
  await app.close();
  process.exit(failed === 0 && (dryRun || left === 0) ? 0 : 1);
}

if (require.main === module) void main();
