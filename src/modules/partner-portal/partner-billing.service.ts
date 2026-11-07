import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { publicId } from '../../common/utils/ids';
import { LeadStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `PartnerContract.terms.billing` */
const BILLING = z.object({
  model: z.enum(['CPL', 'CPA', 'PCT_DISBURSAL']),
  /** Per lead (CPL) or per outcome (CPA), paise. */
  rateMinor: z.number().int().min(0).max(10_000_000_000).optional(),
  /** Share of the outcome amount, basis points (PCT_DISBURSAL). */
  pctBps: z.number().int().min(0).max(10_000).optional(),
  /** Event that earns a CPA / percentage fee. */
  trigger: z.enum(['APPROVED', 'DISBURSED']).default('DISBURSED'),
  gstBps: z.number().int().min(0).max(5_000).default(1_800),
});
export type Billing = z.infer<typeof BILLING>;

export interface InvoiceLine {
  leadRef: string;
  event: string;
  date: string;
  basisMinor: string | null;
  amountMinor: string;
}
interface Ctx {
  ip?: string;
  requestId?: string;
}

export const periodBounds = (period: string): { start: Date; end: Date } => {
  if (!PERIOD.test(period)) throw new BadRequestException('period must be YYYY-MM');
  const [y, m] = period.split('-').map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
};
const halfUp = (num: bigint, den: bigint): bigint => (num * 2n + den) / (den * 2n);
const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rupees = (paise: bigint | string): string => {
  const p = BigInt(paise);
  const whole = p / 100n;
  return `INR ${whole.toLocaleString('en-IN')}.${(p % 100n).toString().padStart(2, '0')}`;
};

@Injectable()
export class PartnerBillingService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  onModuleInit(): void {
    // Maker-checker: one staff member requests issuing, a different one approves (approvals engine enforces maker != checker).
    this.approvals.register('partner_invoice.issue', {
      requiredPermission: 'partners:portal_manage',
      validate: (p) => {
        if (!z.object({ invoiceId: z.string().uuid() }).safeParse(p).success)
          throw new BadRequestException('Invalid payload');
      },
      execute: async (p, tx, ctx) => {
        const { invoiceId } = p as { invoiceId: string };
        const r = await tx.partnerInvoice.updateMany({
          where: { id: invoiceId, status: 'DRAFT' },
          data: { status: 'ISSUED', issuedAt: new Date() },
        });
        if (r.count !== 1) throw new ConflictException('Invoice is no longer a draft');
        await this.audit.record(
          {
            actorId: ctx.decidedBy,
            action: 'partner_invoice.issued',
            entityType: 'partner_invoice',
            entityId: invoiceId,
            metadata: { requestedBy: ctx.requestedBy },
          },
          tx,
        );
      },
    });
  }

  private async billingFor(partnerId: string, start: Date, end: Date): Promise<Billing> {
    const contract = await this.prisma.partnerContract.findFirst({
      where: {
        partnerId,
        effectiveFrom: { lt: end },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    const raw = (contract?.terms as { billing?: unknown } | null)?.billing;
    const parsed = BILLING.safeParse(raw);
    if (!parsed.success)
      throw new UnprocessableEntityException(
        'No valid billing terms (terms.billing) on an active contract for that period',
      );
    const b = parsed.data;
    if ((b.model === 'CPL' || b.model === 'CPA') && b.rateMinor === undefined)
      throw new UnprocessableEntityException('terms.billing.rateMinor is required for CPL/CPA');
    if (b.model === 'PCT_DISBURSAL' && b.pctBps === undefined)
      throw new UnprocessableEntityException('terms.billing.pctBps is required for PCT_DISBURSAL');
    return b;
  }

  async compute(partnerId: string, period: string) {
    const { start, end } = periodBounds(period);
    const b = await this.billingFor(partnerId, start, end);
    const lines: InvoiceLine[] = [];
    const warnings: string[] = [];
    if (b.model === 'CPL') {
      const subs = await this.prisma.partnerSubmission.findMany({
        where: {
          partnerId,
          sentAt: { gte: start, lt: end },
          status: { in: ['SENT', 'ACCEPTED'] },
        },
        include: { lead: { select: { publicId: true } } },
        orderBy: { sentAt: 'asc' },
      });
      for (const s of subs)
        lines.push({
          leadRef: s.lead.publicId,
          event: 'LEAD_DELIVERED',
          date: (s.sentAt as Date).toISOString(),
          basisMinor: null,
          amountMinor: String(b.rateMinor),
        });
    } else {
      const statuses: LeadStatus[] =
        b.trigger === 'APPROVED' ? ['APPROVED_BY_PARTNER'] : ['DISBURSED', 'POLICY_ISSUED'];
      const evs = await this.prisma.leadEvent.findMany({
        where: {
          provenance: 'PARTNER',
          toStatus: { in: statuses },
          createdAt: { gte: start, lt: end },
          lead: { submissions: { some: { partnerId } } },
        },
        orderBy: { id: 'asc' },
        include: {
          lead: {
            select: {
              id: true,
              publicId: true,
              outcomeAmountMinor: true,
              conversionEvents: { where: { status: 'REVERSED' }, select: { id: true } },
            },
          },
        },
      });
      const seen = new Set<string>();
      for (const e of evs) {
        if (seen.has(e.leadId)) continue;
        seen.add(e.leadId);
        if (e.lead.conversionEvents.length) {
          warnings.push(`${e.lead.publicId}: excluded (outcome reversed by chargeback)`);
          continue;
        }
        if (b.model === 'CPA') {
          lines.push({
            leadRef: e.lead.publicId,
            event: e.toStatus as string,
            date: e.createdAt.toISOString(),
            basisMinor: null,
            amountMinor: String(b.rateMinor),
          });
        } else {
          const base = e.lead.outcomeAmountMinor;
          if (base === null) {
            warnings.push(`${e.lead.publicId}: excluded (no outcome amount reported)`);
            continue;
          }
          lines.push({
            leadRef: e.lead.publicId,
            event: e.toStatus as string,
            date: e.createdAt.toISOString(),
            basisMinor: base.toString(),
            amountMinor: halfUp(base * BigInt(b.pctBps ?? 0), 10_000n).toString(),
          });
        }
      }
    }
    const amount = lines.reduce((s, l) => s + BigInt(l.amountMinor), 0n);
    const gst = halfUp(amount * BigInt(b.gstBps), 10_000n);
    return { lines, amount, gst, billing: b, warnings };
  }

  /** Staff: (re)generate the DRAFT invoice for a partner and month. Issued invoices are never regenerated. */
  async generateDraft(partnerId: string, period: string, actorId: string, ctx: Ctx) {
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (!partner) throw new NotFoundException();
    const c = await this.compute(partnerId, period);
    const out = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.partnerInvoice.findUnique({
        where: { partnerId_period: { partnerId, period } },
      });
      if (existing && existing.status !== 'DRAFT')
        throw new ConflictException(`An invoice for ${period} already exists (${existing.status})`);
      const data = {
        amountMinor: c.amount,
        gstMinor: c.gst,
        lines: c.lines as unknown as Prisma.InputJsonValue,
      };
      const inv = existing
        ? await tx.partnerInvoice.update({ where: { id: existing.id }, data })
        : await tx.partnerInvoice.create({
            data: { ...data, publicId: publicId('inv', 10), partnerId, period },
          });
      await this.audit.record(
        {
          actorId,
          action: 'partner_invoice.draft_generated',
          entityType: 'partner_invoice',
          entityId: inv.id,
          metadata: { partnerId, period, lines: c.lines.length, model: c.billing.model },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return inv;
    });
    return { ...this.view(out), warnings: c.warnings };
  }

  view(i: Prisma.PartnerInvoiceGetPayload<object> & { partner?: { displayName: string } }) {
    const lines = i.lines as unknown as InvoiceLine[];
    return {
      id: i.id,
      publicId: i.publicId,
      partnerId: i.partnerId,
      partner: i.partner?.displayName,
      period: i.period,
      status: i.status,
      amountMinor: i.amountMinor,
      gstMinor: i.gstMinor,
      totalMinor: i.amountMinor + i.gstMinor,
      lineCount: lines.length,
      issuedAt: i.issuedAt,
      paidAt: i.paidAt,
      createdAt: i.createdAt,
    };
  }

  async list(opts: {
    partnerId?: string;
    status?: string;
    page: number;
    pageSize: number;
    hideDrafts?: boolean;
  }) {
    const where: Prisma.PartnerInvoiceWhereInput = {
      partnerId: opts.partnerId,
      status: opts.status ? (opts.status as never) : opts.hideDrafts ? { not: 'DRAFT' } : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.partnerInvoice.findMany({
        where,
        orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: { partner: { select: { displayName: true } } },
      }),
      this.prisma.partnerInvoice.count({ where }),
    ]);
    return { items: rows.map((r) => this.view(r)), total };
  }

  /** `partnerId` set => partner self-service: drafts are invisible to partners. */
  async get(idOrPublic: string, partnerId?: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(idOrPublic);
    const i = await this.prisma.partnerInvoice.findFirst({
      where: {
        ...(isUuid ? { id: idOrPublic } : { publicId: idOrPublic }),
        ...(partnerId ? { partnerId, status: { not: 'DRAFT' } } : {}),
      },
      include: { partner: { select: { displayName: true, legalName: true, publicId: true } } },
    });
    if (!i) throw new NotFoundException();
    return {
      ...this.view(i),
      lines: i.lines as unknown as InvoiceLine[],
      legalName: i.partner.legalName,
    };
  }

  async requestIssue(id: string, actorId: string, ctx: Ctx) {
    const i = await this.prisma.partnerInvoice.findUnique({ where: { id } });
    if (!i) throw new NotFoundException();
    if (i.status !== 'DRAFT') throw new ConflictException('Only drafts can be issued');
    if ((i.lines as unknown as unknown[]).length === 0)
      throw new ConflictException('An invoice with no lines cannot be issued');
    return this.approvals.request({
      type: 'partner_invoice.issue',
      entityType: 'partner_invoice',
      entityId: id,
      payload: { invoiceId: id },
      requestedBy: actorId,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
  }

  async setStatus(id: string, to: 'PAID' | 'VOID' | 'DISPUTED', actorId: string, ctx: Ctx) {
    const from =
      to === 'PAID' ? ['ISSUED', 'DISPUTED'] : to === 'DISPUTED' ? ['ISSUED'] : ['DRAFT', 'ISSUED'];
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.partnerInvoice.updateMany({
        where: { id, status: { in: from as never } },
        data: { status: to, ...(to === 'PAID' ? { paidAt: new Date() } : {}) },
      });
      if (r.count !== 1) throw new ConflictException(`Cannot move this invoice to ${to}`);
      await this.audit.record(
        {
          actorId,
          action: `partner_invoice.${to.toLowerCase()}`,
          entityType: 'partner_invoice',
          entityId: id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  /** Dispute raised by the partner on an issued invoice (no PDF; HTML print view below). */
  async partnerDispute(partnerId: string, publicInvoiceId: string, actorId: string, ctx: Ctx) {
    const i = await this.prisma.partnerInvoice.findFirst({
      where: { publicId: publicInvoiceId, partnerId, status: 'ISSUED' },
    });
    if (!i) throw new NotFoundException();
    await this.setStatus(i.id, 'DISPUTED', actorId, ctx);
  }

  async printHtml(idOrPublic: string, partnerId?: string): Promise<string> {
    const inv = await this.get(idOrPublic, partnerId);
    const rows = inv.lines
      .map(
        (l) =>
          `<tr><td>${esc(l.leadRef)}</td><td>${esc(l.event)}</td><td>${esc(l.date.slice(0, 10))}</td><td class="n">${l.basisMinor ? esc(rupees(l.basisMinor)) : ''}</td><td class="n">${esc(rupees(l.amountMinor))}</td></tr>`,
      )
      .join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invoice ${esc(inv.publicId)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin-top:16px}th,td{border-bottom:1px solid #ccc;padding:6px 8px;text-align:left}.n{text-align:right}.tot td{font-weight:700;border-top:2px solid #111}.badge{border:1px solid #111;padding:2px 8px;border-radius:4px}@media print{button{display:none}}</style></head><body>
<h1>Tax invoice ${esc(inv.publicId)} <span class="badge">${esc(inv.status)}</span></h1>
<p>Billed to: <strong>${esc(inv.legalName)}</strong><br>Period: ${esc(inv.period)}<br>Issued: ${esc(inv.issuedAt ? new Date(inv.issuedAt).toISOString().slice(0, 10) : 'not issued')}</p>
<table><thead><tr><th>Lead</th><th>Event</th><th>Date</th><th class="n">Basis</th><th class="n">Fee</th></tr></thead><tbody>${rows}</tbody>
<tfoot><tr class="tot"><td colspan="4">Subtotal</td><td class="n">${esc(rupees(inv.amountMinor))}</td></tr>
<tr><td colspan="4">GST</td><td class="n">${esc(rupees(inv.gstMinor))}</td></tr>
<tr class="tot"><td colspan="4">Total</td><td class="n">${esc(rupees(inv.totalMinor))}</td></tr></tfoot></table>
<p><button onclick="window.print()">Print</button></p></body></html>`;
  }

  // ───────────── statements & reconciliation ─────────────
  async uploadStatement(partnerId: string, period: string, csv: string, actorId: string, ctx: Ctx) {
    periodBounds(period);
    if (Buffer.byteLength(csv) > 2 * 1024 * 1024)
      throw new BadRequestException('File larger than 2 MB');
    this.parseStatement(csv); // validate before storing
    const s = await this.prisma.partnerStatement.create({
      data: { partnerId, period, uploadedFileRef: 'pending', uploadedBy: actorId },
    });
    const ref = `partner-statements/${partnerId}/${s.id}.csv`;
    await this.storage.put(ref, Buffer.from(csv, 'utf8'));
    await this.prisma.partnerStatement.update({
      where: { id: s.id },
      data: { uploadedFileRef: ref },
    });
    await this.audit.record({
      actorId,
      action: 'partner_portal.statement_uploaded',
      entityType: 'partner_statement',
      entityId: s.id,
      metadata: { partnerId, period },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.reconcile(s.id);
  }

  /** CSV with columns leadRef,amountMinor (the partner's own figure for each lead it considers billable). */
  private parseStatement(csv: string): Map<string, bigint> {
    let rows: Record<string, string>[];
    try {
      rows = parse(csv, { columns: true, skip_empty_lines: true, trim: true, bom: true }) as Record<
        string,
        string
      >[];
    } catch {
      throw new BadRequestException('Not a valid CSV');
    }
    if (rows.length > 20_000) throw new BadRequestException('Too many rows');
    const out = new Map<string, bigint>();
    rows.forEach((r, i) => {
      if (!r.leadRef || !/^\d{1,15}$/.test(r.amountMinor ?? ''))
        throw new BadRequestException(
          `Row ${i + 2}: leadRef and integer amountMinor (paise) required`,
        );
      if (out.has(r.leadRef)) throw new BadRequestException(`Row ${i + 2}: duplicate leadRef`);
      out.set(r.leadRef, BigInt(r.amountMinor!));
    });
    return out;
  }

  async reconcile(statementId: string, partnerId?: string) {
    const s = await this.prisma.partnerStatement.findFirst({
      where: { id: statementId, ...(partnerId ? { partnerId } : {}) },
    });
    if (!s) throw new NotFoundException();
    const stmt = this.parseStatement((await this.storage.get(s.uploadedFileRef)).toString('utf8'));
    const inv = await this.prisma.partnerInvoice.findUnique({
      where: { partnerId_period: { partnerId: s.partnerId, period: s.period } },
    });
    if (!inv || inv.status === 'VOID') {
      const summary = { note: 'No invoice exists for this period yet', statementLines: stmt.size };
      await this.prisma.partnerStatement.update({
        where: { id: s.id },
        data: { reconStatus: 'UPLOADED', summary },
      });
      return {
        id: s.id,
        period: s.period,
        reconStatus: 'UPLOADED' as const,
        ...summary,
        diffs: [],
      };
    }
    const ours = new Map(
      (inv.lines as unknown as InvoiceLine[]).map((l) => [l.leadRef, BigInt(l.amountMinor)]),
    );
    const diffs: {
      leadRef: string;
      kind: 'ONLY_IN_INVOICE' | 'ONLY_IN_STATEMENT' | 'AMOUNT_DIFF';
      invoiceMinor: string | null;
      statementMinor: string | null;
      diffMinor: string;
    }[] = [];
    for (const [ref, amt] of ours) {
      const theirs = stmt.get(ref);
      if (theirs === undefined)
        diffs.push({
          leadRef: ref,
          kind: 'ONLY_IN_INVOICE',
          invoiceMinor: amt.toString(),
          statementMinor: null,
          diffMinor: amt.toString(),
        });
      else if (theirs !== amt)
        diffs.push({
          leadRef: ref,
          kind: 'AMOUNT_DIFF',
          invoiceMinor: amt.toString(),
          statementMinor: theirs.toString(),
          diffMinor: (amt - theirs).toString(),
        });
    }
    for (const [ref, amt] of stmt)
      if (!ours.has(ref))
        diffs.push({
          leadRef: ref,
          kind: 'ONLY_IN_STATEMENT',
          invoiceMinor: null,
          statementMinor: amt.toString(),
          diffMinor: (-amt).toString(),
        });
    const summary = {
      invoice: inv.publicId,
      invoiceLines: ours.size,
      statementLines: stmt.size,
      matched: ours.size - diffs.filter((d) => d.kind !== 'ONLY_IN_STATEMENT').length,
      diffCount: diffs.length,
      netDiffMinor: diffs.reduce((a, d) => a + BigInt(d.diffMinor), 0n).toString(),
      diffs: diffs.slice(0, 500),
    };
    const reconStatus = diffs.length === 0 ? 'MATCHED' : 'MISMATCHED';
    await this.prisma.partnerStatement.update({
      where: { id: s.id },
      data: { reconStatus, summary: summary as unknown as Prisma.InputJsonValue },
    });
    return { id: s.id, period: s.period, reconStatus, ...summary };
  }

  async listStatements(opts: {
    partnerId?: string;
    status?: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.PartnerStatementWhereInput = {
      partnerId: opts.partnerId,
      reconStatus: opts.status as never,
    };
    const [rows, total] = await Promise.all([
      this.prisma.partnerStatement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: { partner: { select: { displayName: true } } },
      }),
      this.prisma.partnerStatement.count({ where }),
    ]);
    return {
      items: rows.map((r) => {
        const sm = r.summary as { diffCount?: number; netDiffMinor?: string };
        return {
          id: r.id,
          partner: r.partner.displayName,
          partnerId: r.partnerId,
          period: r.period,
          reconStatus: r.reconStatus,
          diffCount: sm.diffCount ?? null,
          netDiffMinor: sm.netDiffMinor ?? null,
          createdAt: r.createdAt,
        };
      }),
      total,
    };
  }

  async resolveStatement(id: string, note: string, actorId: string, ctx: Ctx) {
    const s = await this.prisma.partnerStatement.findUnique({ where: { id } });
    if (!s) throw new NotFoundException();
    if (s.reconStatus !== 'MISMATCHED')
      throw new ConflictException('Only mismatched statements can be resolved');
    await this.prisma.$transaction(async (tx) => {
      await tx.partnerStatement.update({
        where: { id },
        data: {
          reconStatus: 'RESOLVED',
          summary: {
            ...(s.summary as object),
            resolution: { note, by: actorId, at: new Date().toISOString() },
          },
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'partner_portal.statement_resolved',
          entityType: 'partner_statement',
          entityId: id,
          metadata: { note },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
