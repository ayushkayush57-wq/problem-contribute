import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { safeEqual, sha256Hex } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

export const KEY_SCOPES = ['leads:read', 'leads:write', 'hmac:required'] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];
const RATE_PER_MINUTE = () => Number(process.env.PARTNER_API_RATE_PER_MINUTE ?? 120);

interface Ctx {
  ip?: string;
  requestId?: string;
}
export interface AuthedKey {
  keyId: string;
  partnerId: string;
  partnerPublicId: string;
  scopes: string[];
  name: string;
}

@Injectable()
export class PartnerKeysService {
  private readonly windows = new Map<string, { start: number; n: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The full key is returned exactly once; only its sha256 and a public prefix are stored. */
  async create(
    partnerId: string,
    d: { name: string; scopes: string[]; expiresAt?: Date },
    actorId: string,
    ctx: Ctx,
  ) {
    const scopes = [...new Set(d.scopes)];
    if (scopes.length === 0 || scopes.some((s) => !(KEY_SCOPES as readonly string[]).includes(s)))
      throw new BadRequestException(`Scopes must be from: ${KEY_SCOPES.join(', ')}`);
    if (d.expiresAt && d.expiresAt <= new Date())
      throw new BadRequestException('expiresAt must be in the future');
    if ((await this.prisma.partnerApiKey.count({ where: { partnerId, revokedAt: null } })) >= 10)
      throw new BadRequestException('At most 10 active keys per partner');
    const prefix = `fpk_${randomBytes(4).toString('hex')}`;
    const key = `${prefix}_${randomBytes(32).toString('base64url')}`;
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.partnerApiKey.create({
        data: {
          partnerId,
          name: d.name,
          prefix,
          hash: sha256Hex(key),
          scopes,
          createdBy: actorId,
          expiresAt: d.expiresAt,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'partner_portal.api_key_created',
          entityType: 'partner_api_key',
          entityId: r.id,
          metadata: { partnerId, scopes, prefix },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return r;
    });
    return { ...this.view(row), key };
  }

  private view(r: {
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    expiresAt: Date | null;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
    createdAt: Date;
    partnerId?: string;
  }) {
    return {
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      scopes: r.scopes,
      expiresAt: r.expiresAt,
      lastUsedAt: r.lastUsedAt,
      revokedAt: r.revokedAt,
      createdAt: r.createdAt,
      partnerId: r.partnerId,
    };
  }

  async list(partnerId?: string) {
    const rows = await this.prisma.partnerApiKey.findMany({
      where: { partnerId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { partner: { select: { displayName: true, publicId: true } } },
    });
    return rows.map((r) => ({ ...this.view(r), partner: r.partner }));
  }

  async revoke(id: string, partnerId: string | undefined, actorId: string, ctx: Ctx) {
    const r = await this.prisma.partnerApiKey.findFirst({
      where: { id, ...(partnerId ? { partnerId } : {}), revokedAt: null },
    });
    if (!r) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.partnerApiKey.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit.record(
        {
          actorId,
          action: 'partner_portal.api_key_revoked',
          entityType: 'partner_api_key',
          entityId: id,
          metadata: { partnerId: r.partnerId, prefix: r.prefix },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  /** Machine auth: `Authorization: Bearer fpk_<id>_<secret>`. Same 401 for every failure. */
  async authenticate(header: string | undefined): Promise<AuthedKey> {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const m = /^(fpk_[0-9a-f]{8})_[A-Za-z0-9_-]{20,80}$/.exec(token);
    if (!m) throw new UnauthorizedException();
    const row = await this.prisma.partnerApiKey.findUnique({
      where: { prefix: m[1]! },
      include: { partner: true },
    });
    if (
      !row ||
      !safeEqual(row.hash, sha256Hex(token)) ||
      row.revokedAt ||
      (row.expiresAt && row.expiresAt < new Date()) ||
      row.partner.status !== 'APPROVED'
    )
      throw new UnauthorizedException();
    this.limit(row.id);
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000)
      await this.prisma.partnerApiKey.update({
        where: { id: row.id },
        data: { lastUsedAt: new Date() },
      });
    return {
      keyId: row.id,
      partnerId: row.partnerId,
      partnerPublicId: row.partner.publicId,
      scopes: row.scopes,
      name: row.name,
    };
  }

  /** Per-key fixed window (per process). The IP throttle on the controller is the shared-store backstop. */
  private limit(keyId: string): void {
    const now = Date.now();
    const w = this.windows.get(keyId);
    if (!w || now - w.start > 60_000) this.windows.set(keyId, { start: now, n: 1 });
    else if (++w.n > RATE_PER_MINUTE())
      throw new HttpException('API key rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    if (this.windows.size > 5000) this.windows.clear();
  }

  requireScope(k: AuthedKey, scope: KeyScope): void {
    if (!k.scopes.includes(scope)) throw new ForbiddenException(`Key lacks scope ${scope}`);
  }
}
