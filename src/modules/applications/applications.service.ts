import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { SignedUrlService } from '../../common/files/signed-url.service';
import { publicId } from '../../common/utils/ids';
import { ApplicationStatus, Prisma, Provenance } from '../../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  MalwareScannerPort,
  SCANNER_PORT,
  STORAGE_PORT,
  StoragePort,
} from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';

export const TRUSTED_APP_STATUSES: ReadonlySet<ApplicationStatus> = new Set<ApplicationStatus>([
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'DISBURSED',
  'POLICY_ISSUED',
  'COMPLETED',
]);

const ALLOWED: Record<ApplicationStatus, ApplicationStatus[]> = {
  STARTED: ['DOCUMENTS_PENDING', 'SUBMITTED', 'CANCELLED', 'EXPIRED', 'REJECTED', 'APPROVED'],
  DOCUMENTS_PENDING: ['STARTED', 'SUBMITTED', 'CANCELLED', 'EXPIRED'],
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED', 'DOCUMENTS_PENDING'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'DOCUMENTS_PENDING', 'CANCELLED'],
  APPROVED: ['DISBURSED', 'POLICY_ISSUED', 'CANCELLED', 'COMPLETED'],
  REJECTED: [],
  DISBURSED: ['COMPLETED'],
  POLICY_ISSUED: ['COMPLETED'],
  CANCELLED: [],
  EXPIRED: [],
  COMPLETED: [],
};

const MAGIC: [string, Buffer][] = [
  ['application/pdf', Buffer.from('%PDF')],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47])],
];
const MAX_BYTES = 5 * 1024 * 1024;

interface Ctx {
  ip?: string;
  requestId?: string;
}

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(SCANNER_PORT) private readonly scanner: MalwareScannerPort,
    private readonly signer: SignedUrlService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Idempotent: one application per lead (unique leadId). Checklist comes from the product. */
  async ensureForLead(
    leadId: string,
    tx: Prisma.TransactionClient,
    provenance: Provenance,
    partnerRef?: string,
  ) {
    const existing = await tx.application.findUnique({ where: { leadId } });
    if (existing) return existing;
    const lead = await tx.lead.findUniqueOrThrow({
      where: { id: leadId },
      include: {
        product: true,
        submissions: { where: { status: { in: ['ACCEPTED', 'SENT'] } }, take: 1 },
      },
    });
    if (!lead.productId || !lead.product) throw new BadRequestException('Lead has no product');
    const partnerId = lead.submissions[0]?.partnerId ?? lead.product.partnerId;
    const app = await tx.application.create({
      data: {
        publicId: publicId('app'),
        reference: `APP-${new Date().getUTCFullYear()}-${randomBytes(5).toString('hex').toUpperCase()}`,
        leadId,
        customerId: lead.customerId,
        productId: lead.productId,
        partnerId,
        partnerRef,
        documents: { create: lead.product.documentsRequired.map((docType) => ({ docType })) },
      },
    });
    await tx.applicationEvent.create({
      data: { applicationId: app.id, toStatus: 'STARTED', provenance },
    });
    return app;
  }

  /** Same trust model as leads: third-party-decided statuses only from partners, or an evidenced admin override. */
  async setStatus(
    applicationId: string,
    to: ApplicationStatus,
    p: {
      provenance: Provenance;
      actorId?: string;
      evidence?: string;
      rejectionReason?: string;
      canOverride?: boolean;
      tx?: Prisma.TransactionClient;
    },
    ctx: Ctx = {},
  ) {
    const run = async (tx: Prisma.TransactionClient) => {
      const app = await tx.application.findUnique({ where: { id: applicationId } });
      if (!app) throw new NotFoundException();
      if (app.status === to) throw new ConflictException('Already in that status');
      if (p.provenance === 'STAFF' || p.provenance === 'CUSTOMER') {
        if (TRUSTED_APP_STATUSES.has(to))
          throw new ForbiddenException('This status must come from the provider');
      }
      if (p.provenance === 'ADMIN_EVIDENCE') {
        if (!p.canOverride) throw new ForbiddenException('Missing override permission');
        if (!p.evidence || p.evidence.trim().length < 10)
          throw new BadRequestException('Evidence is required for a manual override');
      }
      if (p.provenance !== 'PARTNER' && !ALLOWED[app.status].includes(to))
        throw new ConflictException(`Cannot move ${app.status} -> ${to}`);
      if (to === 'REJECTED' && !p.rejectionReason)
        throw new BadRequestException('A rejection reason is required');
      const r = await tx.application.updateMany({
        where: { id: app.id, status: app.status },
        data: { status: to, ...(to === 'REJECTED' ? { rejectionReason: p.rejectionReason } : {}) },
      });
      if (r.count !== 1) throw new ConflictException('Application changed concurrently');
      await tx.applicationEvent.create({
        data: {
          applicationId: app.id,
          fromStatus: app.status,
          toStatus: to,
          provenance: p.provenance,
          actorId: p.actorId,
          evidence: p.evidence,
        },
      });
      await this.audit.record(
        {
          actorId: p.actorId,
          actorType: p.actorId ? 'USER' : 'SYSTEM',
          action: 'application.status_changed',
          entityType: 'application',
          entityId: app.id,
          metadata: { from: app.status, to, provenance: p.provenance },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    };
    return p.tx ? run(p.tx) : this.prisma.$transaction(run);
  }

  async requestInfo(applicationId: string, message: string, actorId: string) {
    const app = await this.prisma.application.findUnique({ where: { id: applicationId } });
    if (!app) throw new NotFoundException();
    if (['REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED'].includes(app.status))
      throw new ConflictException('Application is closed');
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.applicationInfoRequest.create({
        data: { applicationId, message, createdBy: actorId },
      });
      await this.audit.record(
        {
          actorId,
          action: 'application.info_requested',
          entityType: 'application',
          entityId: applicationId,
        },
        tx,
      );
      return r;
    });
    if (app.customerId) {
      const c = await this.prisma.customer.findUnique({ where: { id: app.customerId } });
      if (c)
        await this.notifications.notifyUser(
          c.userId,
          'application.info_requested',
          'SMS',
          { reference: app.reference },
          `app.info:${row.id}`,
        );
    }
    return row;
  }

  async fulfilInfo(customerId: string, applicationId: string, requestId: string) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, customerId },
    });
    if (!app) throw new NotFoundException();
    const r = await this.prisma.applicationInfoRequest.updateMany({
      where: { id: requestId, applicationId, status: 'OPEN' },
      data: { status: 'FULFILLED', fulfilledAt: new Date() },
    });
    if (r.count !== 1) throw new NotFoundException();
  }

  // ───────────── documents ─────────────
  detectMime(buf: Buffer): string | null {
    return MAGIC.find(([, sig]) => buf.subarray(0, sig.length).equals(sig))?.[0] ?? null;
  }

  async uploadDocument(
    customerId: string,
    applicationId: string,
    docType: string,
    file: { buffer: Buffer; originalname: string },
    actorUserId: string,
    ctx: Ctx,
  ) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, customerId },
    });
    if (!app) throw new NotFoundException();
    if (
      ['REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED', 'DISBURSED', 'POLICY_ISSUED'].includes(
        app.status,
      )
    )
      throw new ConflictException('Application is closed');
    const doc = await this.prisma.applicationDocument.findUnique({
      where: { applicationId_docType: { applicationId, docType } },
    });
    if (!doc) throw new NotFoundException('Unknown document type for this application');
    if (file.buffer.length === 0 || file.buffer.length > MAX_BYTES)
      throw new BadRequestException('File must be between 1 byte and 5 MB');
    const mime = this.detectMime(file.buffer); // trust content, never the client-declared type
    if (!mime) throw new BadRequestException('Only PDF, JPEG and PNG files are accepted');
    const verdict = await this.scanner.scan(file.buffer);
    if (verdict === 'INFECTED') {
      await this.prisma.applicationDocument.update({
        where: { id: doc.id },
        data: { status: 'INFECTED', storageKey: null, reviewNote: 'Rejected by malware scan' },
      });
      await this.audit.record({
        actorId: actorUserId,
        action: 'document.infected',
        entityType: 'application',
        entityId: applicationId,
        metadata: { docType },
      });
      throw new BadRequestException('File rejected by security scan');
    }
    const key = `apps/${applicationId}/${doc.id}-${randomBytes(8).toString('hex')}`;
    await this.storage.put(key, file.buffer);
    if (doc.storageKey) await this.storage.delete(doc.storageKey).catch(() => undefined);
    // UNAVAILABLE scanner => quarantined (PENDING_SCAN) and not downloadable
    const status = verdict === 'CLEAN' ? 'UPLOADED' : 'PENDING_SCAN';
    await this.prisma.$transaction(async (tx) => {
      await tx.applicationDocument.update({
        where: { id: doc.id },
        data: {
          status,
          storageKey: key,
          filename: file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 120),
          mime,
          sizeBytes: file.buffer.length,
          sha256: createHash('sha256').update(file.buffer).digest('hex'),
          uploadedBy: actorUserId,
          reviewNote: null,
        },
      });
      await this.audit.record(
        {
          actorId: actorUserId,
          action: 'document.uploaded',
          entityType: 'application',
          entityId: applicationId,
          metadata: { docType, status },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    return { docType, status };
  }

  async reviewDocument(
    applicationId: string,
    docId: string,
    verdict: 'VERIFIED' | 'REJECTED',
    note: string | undefined,
    actorId: string,
  ) {
    const doc = await this.prisma.applicationDocument.findFirst({
      where: { id: docId, applicationId },
    });
    if (!doc) throw new NotFoundException();
    if (doc.status !== 'UPLOADED')
      throw new ConflictException('Only clean, uploaded documents can be reviewed');
    if (verdict === 'REJECTED' && !note)
      throw new BadRequestException('A note is required when rejecting');
    await this.prisma.$transaction(async (tx) => {
      await tx.applicationDocument.update({
        where: { id: docId },
        data: { status: verdict, reviewNote: note },
      });
      await this.audit.record(
        {
          actorId,
          action: `document.${verdict.toLowerCase()}`,
          entityType: 'application',
          entityId: applicationId,
          metadata: { docType: doc.docType },
        },
        tx,
      );
    });
  }

  async downloadUrl(applicationId: string, docId: string, actorId: string, ctx: Ctx) {
    const doc = await this.prisma.applicationDocument.findFirst({
      where: { id: docId, applicationId },
    });
    if (!doc || !doc.storageKey) throw new NotFoundException();
    if (!['UPLOADED', 'VERIFIED'].includes(doc.status))
      throw new ConflictException('Document is not available (pending scan or rejected)');
    await this.audit.record({
      actorId,
      action: 'document.download_url_issued',
      entityType: 'application',
      entityId: applicationId,
      metadata: { docType: doc.docType },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.signer.sign({
      key: doc.storageKey,
      filename: doc.filename ?? 'document',
      mime: doc.mime ?? 'application/octet-stream',
      actorId,
    });
  }
}
