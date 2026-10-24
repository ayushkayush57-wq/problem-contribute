import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';

export interface ApprovalHandler {
  /** Permission the checker must hold in addition to approvals:decide. */
  requiredPermission: string;
  /** Throws BadRequestException when the payload is not acceptable (checked at request and at approval time). */
  validate(payload: Prisma.JsonValue): void;
  /** Applies the change inside the approval transaction; a throw rolls the approval back. */
  execute(
    payload: Prisma.JsonValue,
    tx: Prisma.TransactionClient,
    ctx: { requestedBy: string; decidedBy: string },
  ): Promise<void>;
}

@Injectable()
export class ApprovalsService {
  private readonly handlers = new Map<string, ApprovalHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ac: AccessControlService,
    private readonly catalogEvents: CatalogEvents,
  ) {}

  register(type: string, handler: ApprovalHandler): void {
    if (this.handlers.has(type)) throw new Error(`Approval handler already registered: ${type}`);
    this.handlers.set(type, handler);
  }

  private handler(type: string): ApprovalHandler {
    const h = this.handlers.get(type);
    if (!h) throw new BadRequestException(`Unknown approval type ${type}`);
    return h;
  }

  async request(args: {
    type: string;
    entityType: string;
    entityId: string;
    payload: Prisma.InputJsonValue;
    requestedBy: string;
    ip?: string;
    requestId?: string;
  }) {
    this.handler(args.type).validate(args.payload as Prisma.JsonValue);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const r = await tx.approvalRequest.create({
          data: {
            type: args.type,
            entityType: args.entityType,
            entityId: args.entityId,
            payload: args.payload,
            requestedBy: args.requestedBy,
          },
        });
        await this.audit.record(
          {
            actorId: args.requestedBy,
            action: 'approval.requested',
            entityType: 'approval',
            entityId: r.id,
            metadata: { type: args.type, target: args.entityId },
            ip: args.ip,
            requestId: args.requestId,
          },
          tx,
        );
        return r;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('A pending request already exists for this item');
      }
      throw e;
    }
  }

  async decide(
    id: string,
    actorId: string,
    decision: 'APPROVED' | 'REJECTED',
    note: string | undefined,
    ci: { ip?: string; requestId?: string },
  ) {
    const req = await this.prisma.approvalRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException();
    if (req.requestedBy === actorId)
      throw new ForbiddenException('You cannot decide your own request');
    const handler = this.handler(req.type);
    if (
      decision === 'APPROVED' &&
      !(await this.ac.permissionsOf(actorId)).has(handler.requiredPermission)
    ) {
      throw new ForbiddenException('Missing permission to approve this request type');
    }
    const out = await this.prisma.$transaction(async (tx) => {
      // atomic claim: concurrent approve/reject of the same request resolves to exactly one winner
      const claimed = await tx.approvalRequest.updateMany({
        where: { id, status: 'PENDING', requestedBy: { not: actorId } },
        data: {
          status: decision,
          decidedBy: actorId,
          decidedAt: new Date(),
          decisionNote: note ?? null,
        },
      });
      if (claimed.count !== 1) throw new ConflictException('Request is no longer pending');
      if (decision === 'APPROVED') {
        handler.validate(req.payload);
        await handler.execute(req.payload, tx, {
          requestedBy: req.requestedBy,
          decidedBy: actorId,
        });
      }
      await this.audit.record(
        {
          actorId,
          action: decision === 'APPROVED' ? 'approval.approved' : 'approval.rejected',
          entityType: 'approval',
          entityId: id,
          metadata: { type: req.type, target: req.entityId, requestedBy: req.requestedBy },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return tx.approvalRequest.findUniqueOrThrow({ where: { id } });
    });
    if (decision === 'APPROVED') this.catalogEvents.changed(); // an approved change may alter what the public catalog may show
    return out;
  }

  async cancel(id: string, actorId: string, ci: { ip?: string; requestId?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.approvalRequest.updateMany({
        where: { id, status: 'PENDING', requestedBy: actorId },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      if (r.count !== 1) throw new NotFoundException('No pending request of yours with this id');
      await this.audit.record(
        {
          actorId,
          action: 'approval.cancelled',
          entityType: 'approval',
          entityId: id,
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
    });
  }
}
