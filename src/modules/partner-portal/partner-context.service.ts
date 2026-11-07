import { ForbiddenException, Injectable } from '@nestjs/common';
import { PartnerUserRole } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export interface PartnerCtx {
  userId: string;
  partnerId: string;
  partnerPublicId: string;
  partnerName: string;
  role: PartnerUserRole;
}

const WRITE_ROLES: PartnerUserRole[] = ['OWNER', 'ADMIN', 'OPS'];

/**
 * The ONLY place a partner scope is derived: from the authenticated user id (token), never from a path, query or body.
 * Re-checked on every request so disabling a membership or suspending the partner cuts access immediately.
 */
@Injectable()
export class PartnerContextService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(userId: string): Promise<PartnerCtx> {
    const m = await this.prisma.partnerUser.findFirst({
      where: { userId, disabledAt: null, partner: { status: 'APPROVED' } },
      include: { partner: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!m) throw new ForbiddenException('No active partner membership');
    return {
      userId,
      partnerId: m.partnerId,
      partnerPublicId: m.partner.publicId,
      partnerName: m.partner.displayName,
      role: m.role,
    };
  }

  /** Throws unless the role may change data (VIEWER is read-only). */
  requireWrite(c: PartnerCtx): void {
    if (!WRITE_ROLES.includes(c.role)) throw new ForbiddenException('Read-only role');
  }
  requireAdmin(c: PartnerCtx): void {
    if (c.role !== 'OWNER' && c.role !== 'ADMIN')
      throw new ForbiddenException('Admin role required');
  }
  requireOwner(c: PartnerCtx): void {
    if (c.role !== 'OWNER') throw new ForbiddenException('Owner role required');
  }
}
