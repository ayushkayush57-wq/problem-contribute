import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import {
  EmployerVerification,
  EmployerVerificationMethod,
  EmployerVerificationStatus,
  Prisma,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { OPEN_APP_STATUSES } from '../application-journey/journey.state';
import { AuditService } from '../audit/audit.service';
import {
  canMove,
  checkDecision,
  EmployerStatus,
  maskEmail,
  normalizeEmployer,
  OPEN_STATUSES,
} from './employer.rules';

interface Ctx {
  ip?: string;
  requestId?: string;
}

@Injectable()
export class EmployerVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
  ) {}

  private async ownApp(userId: string, appPublicId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    const app = c
      ? await this.prisma.application.findFirst({
          where: { publicId: appPublicId, customerId: c.id },
        })
      : null;
    if (!c || c.anonymizedAt || !app) throw new NotFoundException();
    return app;
  }

  /** What the customer sees: the status and the team's message, never evidence references or staff identities. */
  private customerView(r: EmployerVerification) {
    return {
      id: r.id,
      employerName: r.employerName,
      method: r.method,
      status: r.status,
      message: ['VERIFIED', 'FAILED', 'WAIVED'].includes(r.status) ? r.note : null,
      verifiedAt: r.verifiedAt,
      createdAt: r.createdAt,
    };
  }

  async listMine(userId: string, appPublicId: string) {
    const app = await this.ownApp(userId, appPublicId);
    const rows = await this.prisma.employerVerification.findMany({
      where: { applicationId: app.id },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.customerView(r));
  }

  async submit(
    userId: string,
    appPublicId: string,
    dto: { employerName: string; method: string; hrEmail?: string },
    ctx: Ctx,
  ) {
    const app = await this.ownApp(userId, appPublicId);
    if (!OPEN_APP_STATUSES.has(app.status))
      throw new ConflictException('This application is closed; employer details cannot be changed');
    if (dto.method === 'HR_EMAIL' && !dto.hrEmail)
      throw new BadRequestException('An HR email is needed for HR email verification');
    if (dto.method !== 'HR_EMAIL' && dto.hrEmail)
      throw new BadRequestException('An HR email is only used for HR email verification');
    const name = dto.employerName.trim();
    const norm = normalizeEmployer(name);
    if (norm.length < 2) throw new BadRequestException('Employer name is not valid');
    const open = await this.prisma.employerVerification.findFirst({
      where: { applicationId: app.id, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    });
    if (open) throw new ConflictException('An employer verification is already in progress');
    const done = await this.prisma.employerVerification.findFirst({
      where: { applicationId: app.id, status: 'VERIFIED' },
    });
    if (done) throw new ConflictException('Your employer is already verified for this application');
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.employerVerification.create({
        data: {
          applicationId: app.id,
          employerName: name,
          employerNameNorm: norm,
          method: dto.method as EmployerVerificationMethod,
          contactEncrypted: dto.hrEmail ? this.crypto.encrypt(dto.hrEmail.trim()) : null,
          contactHash: dto.hrEmail ? this.pii.blindIndex(dto.hrEmail) : null,
          requestedBy: userId,
          simulated: false,
        },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'employer.verification_requested',
          entityType: 'application',
          entityId: app.id,
          metadata: { verificationId: r.id, method: dto.method },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return r;
    });
    return this.customerView(row);
  }

  // ───────── staff ─────────

  private staffView(
    r: EmployerVerification & { application: { reference: string; publicId: string } },
  ) {
    return {
      id: r.id,
      applicationId: r.applicationId,
      applicationReference: r.application.reference,
      employerName: r.employerName,
      method: r.method,
      status: r.status,
      contactMasked: r.contactEncrypted ? maskEmail(this.crypto.decrypt(r.contactEncrypted)) : null,
      evidenceRef: r.evidenceRef,
      note: r.note,
      simulated: r.simulated,
      verifiedBy: r.verifiedBy,
      verifiedAt: r.verifiedAt,
      createdAt: r.createdAt,
    };
  }

  async adminList(q: { status?: string; page: number; pageSize: number }) {
    const where: Prisma.EmployerVerificationWhereInput = q.status
      ? { status: q.status as EmployerVerificationStatus }
      : { status: { in: OPEN_STATUSES } };
    const [rows, total] = await Promise.all([
      this.prisma.employerVerification.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { application: { select: { reference: true, publicId: true } } },
      }),
      this.prisma.employerVerification.count({ where }),
    ]);
    return {
      data: rows.map((r) => this.staffView(r)),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  async decide(
    id: string,
    dto: { status: EmployerStatus; method?: string; evidenceRef?: string; note?: string },
    actorId: string,
    ctx: Ctx,
  ) {
    const cur = await this.prisma.employerVerification.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException();
    const from = cur.status as EmployerStatus;
    if (!canMove(from, dto.status))
      throw new ConflictException(
        `A ${from.toLowerCase()} verification cannot move to ${dto.status.toLowerCase()}`,
      );
    const check = checkDecision({
      to: dto.status,
      method: dto.method,
      currentMethod: cur.method,
      evidenceRef: dto.evidenceRef,
      note: dto.note,
    });
    if (!check.ok) throw new BadRequestException(check.message);
    if (dto.status === 'VERIFIED' && dto.evidenceRef && /^[0-9a-f-]{36}$/i.test(dto.evidenceRef)) {
      // an id-shaped reference must point at something that belongs to this application
      const [d, k] = await Promise.all([
        this.prisma.applicationDocument.count({
          where: { id: dto.evidenceRef, applicationId: cur.applicationId },
        }),
        this.prisma.kycRecord.count({
          where: { id: dto.evidenceRef, applicationId: cur.applicationId },
        }),
      ]);
      if (d + k === 0)
        throw new BadRequestException('Evidence reference does not belong to this application');
    }
    const terminal = dto.status !== 'IN_PROGRESS';
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.employerVerification.updateMany({
        where: { id, status: from },
        data: {
          status: dto.status,
          ...(dto.method ? { method: dto.method as EmployerVerificationMethod } : {}),
          ...(dto.evidenceRef ? { evidenceRef: dto.evidenceRef } : {}),
          ...(dto.note !== undefined ? { note: dto.note.trim() || null } : {}),
          ...(terminal ? { verifiedBy: actorId, verifiedAt: new Date() } : {}),
        },
      });
      if (r.count !== 1)
        throw new ConflictException('This verification was changed by someone else');
      await this.audit.record(
        {
          actorId,
          action: `employer.verification_${dto.status.toLowerCase()}`,
          entityType: 'application',
          entityId: cur.applicationId,
          metadata: {
            verificationId: id,
            from,
            to: dto.status,
            method: dto.method ?? cur.method,
            hasEvidence: !!dto.evidenceRef,
          },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return r;
    });
    const row = await this.prisma.employerVerification.findUniqueOrThrow({
      where: { id },
      include: { application: { select: { reference: true, publicId: true } } },
    });
    return this.staffView(row);
  }
}
