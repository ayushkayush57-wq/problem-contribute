import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { TtlCache } from '../../common/utils/ttl-cache';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { SETTINGS } from './settings.registry';

interface Ctx {
  ip?: string;
  requestId?: string;
}

@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly catalogEvents: CatalogEvents,
    @Inject(APP_ENV) env: Env,
  ) {
    this.cache = new TtlCache(env.CONFIG_CACHE_TTL_MS, 200);
  }

  private readonly cache: TtlCache<unknown>;

  onModuleInit(): void {
    this.catalogEvents.onChange(() => this.cache.clear()); // any governed change drops cached configuration in this process
    this.approvals.register('setting.change', {
      requiredPermission: 'settings:manage',
      validate: (p) => {
        const { key, value } = (p ?? {}) as { key?: string; value?: unknown };
        this.parse(key ?? '', value);
      },
      execute: async (p, tx, ctx) => {
        const { key, value } = p as { key: string; value: Prisma.InputJsonValue };
        await this.apply(key, value, ctx.decidedBy, tx, { ip: undefined });
      },
    });
  }

  private parse(key: string, value: unknown): unknown {
    const def = SETTINGS[key];
    if (!def) throw new NotFoundException(`Unknown setting ${key}`);
    const r = def.schema.safeParse(value);
    if (!r.success)
      throw new BadRequestException(
        `Invalid value for ${key}: ${r.error.issues.map((i) => i.message).join('; ')}`,
      );
    return r.data;
  }

  async get<T = unknown>(key: string): Promise<T> {
    const def = SETTINGS[key];
    if (!def) throw new NotFoundException(`Unknown setting ${key}`);
    return this.cache.getOrLoad(key, async () => {
      const row = await this.prisma.systemSetting.findUnique({ where: { key } });
      return row ? row.value : def.default;
    }) as Promise<T>;
  }

  async list() {
    const [rows, pending] = await Promise.all([
      this.prisma.systemSetting.findMany(),
      this.prisma.approvalRequest.findMany({
        where: { type: 'setting.change', status: 'PENDING' },
        select: { id: true, entityId: true, payload: true },
      }),
    ]);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return Object.entries(SETTINGS).map(([key, def]) => ({
      key,
      description: def.description,
      value: byKey.get(key)?.value ?? def.default,
      isDefault: !byKey.has(key),
      requiresApproval: def.requiresApproval,
      updatedAt: byKey.get(key)?.updatedAt ?? null,
      pendingApproval: pending.find((p) => p.entityId === key) ?? null,
    }));
  }

  private async apply(
    key: string,
    value: Prisma.InputJsonValue,
    actorId: string,
    tx: Prisma.TransactionClient,
    ctx: Ctx,
  ) {
    const prev = await tx.systemSetting.findUnique({ where: { key } });
    await tx.systemSetting.upsert({
      where: { key },
      update: { value, updatedBy: actorId },
      create: { key, value, updatedBy: actorId },
    });
    await this.audit.record(
      {
        actorId,
        action: 'setting.changed',
        entityType: 'setting',
        entityId: key,
        metadata: {
          from: (prev?.value ?? SETTINGS[key]?.default ?? null) as Prisma.InputJsonValue,
          to: value,
        },
        ip: ctx.ip,
        requestId: ctx.requestId,
      },
      tx,
    );
  }

  /** Applies directly, or opens an approval request for sensitive keys. */
  async change(
    key: string,
    rawValue: unknown,
    actorId: string,
    ctx: Ctx,
  ): Promise<{ applied: true } | { applied: false; approvalId: string }> {
    const value = this.parse(key, rawValue) as Prisma.InputJsonValue;
    if (SETTINGS[key]!.requiresApproval) {
      const r = await this.approvals.request({
        type: 'setting.change',
        entityType: 'setting',
        entityId: key,
        payload: { key, value },
        requestedBy: actorId,
        ...ctx,
      });
      return { applied: false, approvalId: r.id };
    }
    await this.prisma.$transaction((tx) => this.apply(key, value, actorId, tx, ctx));
    this.catalogEvents.changed();
    return { applied: true };
  }
}
