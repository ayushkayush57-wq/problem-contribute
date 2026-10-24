import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sha256Hex } from '../../common/crypto/crypto.service';
import { TtlCache } from '../../common/utils/ttl-cache';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';

@Injectable()
export class ConsentService {
  private readonly cache: TtlCache<Awaited<ReturnType<ConsentService['currentVersionUncached']>>>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) env: Env,
  ) {
    this.cache = new TtlCache(env.CONFIG_CACHE_TTL_MS, 50);
  }

  async publishVersion(purpose: string, text: string, effectiveAt: Date) {
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.consentVersion.findFirst({
        where: { purpose },
        orderBy: { version: 'desc' },
      });
      const version = (last?.version ?? 0) + 1;
      if (last && last.textHash === sha256Hex(text))
        throw new ConflictException('Text identical to current version');
      if (last)
        await tx.consentVersion.update({
          where: { id: last.id },
          data: { retiredAt: effectiveAt },
        });
      this.cache.clear();
      return tx.consentVersion.create({
        data: { purpose, version, text, textHash: sha256Hex(text), effectiveAt },
      });
    });
  }

  currentVersion(purpose: string) {
    return this.cache.getOrLoad(purpose, () => this.currentVersionUncached(purpose));
  }

  private currentVersionUncached(purpose: string) {
    return this.prisma.consentVersion.findFirst({
      where: { purpose, retiredAt: null, effectiveAt: { lte: new Date() } },
      orderBy: { version: 'desc' },
    });
  }

  /** Records a grant or withdrawal against the *current* version of a purpose. Append-only. */
  async record(
    subjectType: string,
    subjectId: string,
    purpose: string,
    granted: boolean,
    channel: string,
    ctx: { ip?: string; userAgent?: string } = {},
  ) {
    const v = await this.currentVersion(purpose);
    if (!v) throw new NotFoundException(`No active consent text for ${purpose}`);
    return this.prisma.consentRecord.create({
      data: {
        subjectType,
        subjectId,
        consentVersionId: v.id,
        granted,
        channel,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
  }

  /** Latest record wins; no record = no consent. Consent to an older text version does not count. */
  async hasConsent(subjectType: string, subjectId: string, purpose: string): Promise<boolean> {
    const latest = await this.prisma.consentRecord.findFirst({
      where: { subjectType, subjectId, version: { purpose } },
      orderBy: { createdAt: 'desc' },
      include: { version: true },
    });
    return !!latest && latest.granted && latest.version.retiredAt === null;
  }
}
