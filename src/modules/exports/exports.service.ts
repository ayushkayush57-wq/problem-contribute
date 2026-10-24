import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { PiiService } from '../../common/crypto/pii.service';
import { SignedUrlService } from '../../common/files/signed-url.service';
import { csvRow } from '../../common/utils/csv';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';

export const EXPORT_ROW_CAP = 200_000;
const BATCH = 1000;
const TTL_MS = 24 * 3_600_000;
const MAX_ACTIVE = 5;

/** What a user needs, besides data:export, to export each dataset. */
const KIND_PERMISSION: Record<string, string> = {
  LEADS: 'leads:view_all',
  COMMISSIONS: 'commissions:view',
  PAYOUTS: 'payouts:view',
  CONVERSIONS: 'conversions:view',
};

interface Filters {
  from?: string;
  to?: string;
  status?: string;
  vertical?: string;
}

@Injectable()
export class ExportsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly ac: AccessControlService,
    private readonly pii: PiiService,
    private readonly signer: SignedUrlService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  onModuleInit(): void {
    this.jobs.register<{ exportId: string }>('export.run', (p) => this.run(p.exportId), {
      baseBackoffMs: 10_000,
    });
    this.jobs.register(
      'export.cleanup',
      async () => {
        const old = await this.prisma.exportJob.findMany({
          where: { status: 'COMPLETED', expiresAt: { lt: new Date() } },
          take: 100,
        });
        for (const e of old) {
          if (e.storageKey) await this.storage.delete(e.storageKey).catch(() => undefined);
          await this.prisma.exportJob.update({
            where: { id: e.id },
            data: { status: 'EXPIRED', storageKey: null },
          });
        }
      },
      { recurringMs: 3_600_000 },
    );
  }

  async request(
    kind: string,
    purpose: string,
    filters: Filters,
    actorId: string,
    ctx: { ip?: string; requestId?: string },
  ) {
    const perms = await this.ac.permissionsOf(actorId);
    const need = KIND_PERMISSION[kind];
    if (!need) throw new BadRequestException('Unsupported export kind');
    if (!perms.has(need)) throw new ForbiddenException(`Exporting ${kind} needs ${need}`);
    if (purpose.trim().length < 10)
      throw new BadRequestException('State the purpose of this export (min 10 characters)');
    const active = await this.prisma.exportJob.count({
      where: { requestedBy: actorId, status: { in: ['QUEUED', 'RUNNING'] } },
    });
    if (active >= MAX_ACTIVE)
      throw new HttpException('Too many exports in progress', HttpStatus.TOO_MANY_REQUESTS);
    // Personal data columns are included only for holders of sensitive:view; otherwise they are masked.
    const containsPii = kind === 'LEADS' && perms.has('sensitive:view');
    const job = await this.prisma.$transaction(async (tx) => {
      const j = await tx.exportJob.create({
        data: {
          kind,
          purpose: purpose.trim(),
          filters: filters as Prisma.InputJsonValue,
          containsPii,
          requestedBy: actorId,
        },
      });
      await this.jobs.enqueue('export.run', { exportId: j.id }, { dedupeKey: `ex:${j.id}` }, tx);
      await this.audit.record(
        {
          actorId,
          action: 'export.requested',
          entityType: 'export',
          entityId: j.id,
          metadata: {
            kind,
            purpose: purpose.trim().slice(0, 200),
            containsPii,
            filters: filters as Prisma.InputJsonValue,
          },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return j;
    });
    return job;
  }

  // ───────────── generation (streamed, bounded) ─────────────
  /** One unreadable row must not abort a whole export; it is flagged instead. */
  private safeDecrypt(v: string): string {
    try {
      return this.pii.decrypt(v);
    } catch {
      return '[unreadable]';
    }
  }

  private async *lines(kind: string, f: Filters, pii: boolean): AsyncGenerator<string> {
    const range =
      f.from || f.to
        ? { gte: f.from ? new Date(f.from) : undefined, lt: f.to ? new Date(f.to) : undefined }
        : undefined;
    let cursor: string | undefined;
    let count = 0;
    const page = async <T extends { id: string }>(
      fetch: (args: { cursor?: string }) => Promise<T[]>,
    ) => {
      const rows = await fetch({ cursor });
      if (rows.length) cursor = rows[rows.length - 1]!.id;
      return rows;
    };
    if (kind === 'LEADS') {
      yield csvRow([
        'lead_ref',
        'created_at',
        'status',
        'vertical',
        'source',
        'category',
        'name',
        'phone',
        'email',
        'city',
      ]);
      for (;;) {
        const rows = await page((a) =>
          this.prisma.lead.findMany({
            where: { createdAt: range, status: f.status as never, vertical: f.vertical as never },
            orderBy: { id: 'asc' },
            take: BATCH,
            ...(a.cursor ? { cursor: { id: a.cursor }, skip: 1 } : {}),
            include: { category: { select: { key: true } } },
          }),
        );
        if (!rows.length) return;
        for (const l of rows) {
          if (++count > EXPORT_ROW_CAP)
            throw new BadRequestException(
              `Export exceeds ${EXPORT_ROW_CAP} rows; narrow the filters`,
            );
          const deleted = l.phoneEncrypted === 'deleted';
          yield csvRow([
            l.publicId,
            l.createdAt,
            l.status,
            l.vertical,
            l.source,
            l.category.key,
            pii && !deleted
              ? l.name
              : l.name
                  .split(' ')
                  .map((p) => p[0] ?? '')
                  .join('. ') + '.',
            deleted ? '' : pii ? this.safeDecrypt(l.phoneEncrypted) : this.pii.mask(l.phoneLast4),
            pii && l.emailEncrypted && !deleted ? this.safeDecrypt(l.emailEncrypted) : '',
            pii ? l.city : '',
          ]);
        }
      }
    }
    if (kind === 'COMMISSIONS') {
      yield csvRow([
        'commission_id',
        'created_at',
        'publisher_id',
        'campaign_id',
        'amount_minor',
        'currency',
        'status',
      ]);
      for (;;) {
        const rows = await page((a) =>
          this.prisma.commission.findMany({
            where: { createdAt: range, status: f.status as never },
            orderBy: { id: 'asc' },
            take: BATCH,
            ...(a.cursor ? { cursor: { id: a.cursor }, skip: 1 } : {}),
          }),
        );
        if (!rows.length) return;
        for (const c of rows) {
          if (++count > EXPORT_ROW_CAP) throw new BadRequestException('Export too large');
          yield csvRow([
            c.id,
            c.createdAt,
            c.publisherId,
            c.campaignId,
            c.amountMinor,
            c.currency,
            c.status,
          ]);
        }
      }
    }
    if (kind === 'PAYOUTS') {
      yield csvRow([
        'payout_ref',
        'created_at',
        'publisher_id',
        'amount_minor',
        'currency',
        'status',
        'invoice_ref',
      ]);
      for (;;) {
        const rows = await page((a) =>
          this.prisma.payoutRequest.findMany({
            where: { createdAt: range, status: f.status as never },
            orderBy: { id: 'asc' },
            take: BATCH,
            ...(a.cursor ? { cursor: { id: a.cursor }, skip: 1 } : {}),
          }),
        );
        if (!rows.length) return;
        for (const p of rows) {
          if (++count > EXPORT_ROW_CAP) throw new BadRequestException('Export too large');
          yield csvRow([
            p.publicId,
            p.createdAt,
            p.publisherId,
            p.amountMinor,
            p.currency,
            p.status,
            p.invoiceRef,
          ]);
        }
      }
    }
    if (kind === 'CONVERSIONS') {
      yield csvRow([
        'conversion_id',
        'created_at',
        'publisher_id',
        'campaign_id',
        'type',
        'status',
        'reason',
      ]);
      for (;;) {
        const rows = await page((a) =>
          this.prisma.conversionEvent.findMany({
            where: { createdAt: range, status: f.status as never },
            orderBy: { id: 'asc' },
            take: BATCH,
            ...(a.cursor ? { cursor: { id: a.cursor }, skip: 1 } : {}),
          }),
        );
        if (!rows.length) return;
        for (const c of rows) {
          if (++count > EXPORT_ROW_CAP) throw new BadRequestException('Export too large');
          yield csvRow([
            c.id,
            c.createdAt,
            c.publisherId,
            c.campaignId,
            c.type,
            c.status,
            c.reason,
          ]);
        }
      }
    }
  }

  async run(exportId: string): Promise<void> {
    const claimed = await this.prisma.exportJob.updateMany({
      where: { id: exportId, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    if (claimed.count !== 1) return; // already run / running elsewhere
    const job = await this.prisma.exportJob.findUniqueOrThrow({ where: { id: exportId } });
    const key = `exports/${job.id}.csv`;
    let rows = 0;
    try {
      const gen = this.lines(job.kind, job.filters as Filters, job.containsPii);
      const stream = Readable.from(
        (async function* () {
          for await (const line of gen) {
            rows++;
            yield line;
          }
        })(),
      );
      await this.storage.putStream(key, stream);
      await this.prisma.exportJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          storageKey: key,
          rowCount: Math.max(0, rows - 1),
          completedAt: new Date(),
          expiresAt: new Date(Date.now() + TTL_MS),
        },
      });
    } catch (e) {
      await this.storage.delete(key).catch(() => undefined);
      await this.prisma.exportJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
        },
      });
    }
  }

  // ───────────── access ─────────────
  async list(actorId: string) {
    const all = (await this.ac.permissionsOf(actorId)).has('exports:view_all');
    return this.prisma.exportJob.findMany({
      where: all ? {} : { requestedBy: actorId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        kind: true,
        purpose: true,
        status: true,
        containsPii: true,
        rowCount: true,
        requestedBy: true,
        createdAt: true,
        expiresAt: true,
        error: true,
      },
    });
  }

  async downloadUrl(id: string, actorId: string, ctx: { ip?: string; requestId?: string }) {
    const j = await this.prisma.exportJob.findUnique({ where: { id } });
    if (!j) throw new NotFoundException();
    const perms = await this.ac.permissionsOf(actorId);
    if (j.requestedBy !== actorId && !perms.has('exports:view_all')) throw new NotFoundException();
    if (!perms.has('data:export')) throw new ForbiddenException();
    if (j.status !== 'COMPLETED' || !j.storageKey || (j.expiresAt && j.expiresAt < new Date()))
      throw new ConflictException('Export is not available (not finished, failed or expired)');
    // re-check at download time: a user who lost sensitive:view cannot fetch an old PII export
    if (j.containsPii && !perms.has('sensitive:view'))
      throw new ForbiddenException('sensitive:view is required to download this export');
    await this.audit.record({
      actorId,
      action: 'export.download_url_issued',
      entityType: 'export',
      entityId: id,
      metadata: { kind: j.kind, containsPii: j.containsPii, owner: j.requestedBy },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.signer.sign({
      key: j.storageKey,
      filename: `${j.kind.toLowerCase()}-${j.id.slice(0, 8)}.csv`,
      mime: 'text/csv; charset=utf-8',
      actorId,
    });
  }
}
