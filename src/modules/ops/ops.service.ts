import { Inject, Injectable } from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import {
  EMAIL_PROVIDERS,
  EmailPort,
  PAYMENT_PORT,
  PaymentPort,
  SCANNER_PORT,
  MalwareScannerPort,
  SMS_PROVIDERS,
  SmsPort,
  WHATSAPP_PROVIDERS,
  WhatsAppPort,
  PUSH_PROVIDERS,
  PushPort,
} from '../../integrations/ports';
import { QuoteAdapterRegistry } from '../../integrations/insurance-quotes/registry';
import { ClickBuffer } from '../tracking/click-buffer.service';
import { CREDIT_BUREAU_PORT, CreditBureauPort } from '../../integrations/credit/credit.port';
import {
  AA_PORT,
  AccountAggregatorPort,
  DIGILOCKER_PORT,
  DigiLockerPort,
  ESIGN_PORT,
  ESignPort,
  MANDATE_PORT,
  MandatePort,
  PAN_PORT,
  PanVerificationPort,
  PENNY_DROP_PORT,
  PennyDropPort,
  VIDEO_KYC_PORT,
  VideoKycPort,
} from '../../integrations/kyc/kyc.ports';

import { LLM_PORT, LlmPort } from '../../integrations/llm/llm.port';
import { OCR_PORT, OcrPort } from '../../integrations/ocr/ocr.port';

export type Health = 'HEALTHY' | 'DEGRADED' | 'DOWN' | 'IDLE' | 'DISABLED';

@Injectable()
export class OpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly clicks: ClickBuffer,
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(EMAIL_PROVIDERS) private readonly email: EmailPort[],
    @Inject(SMS_PROVIDERS) private readonly sms: SmsPort[],
    @Inject(WHATSAPP_PROVIDERS) private readonly wa: WhatsAppPort[],
    @Inject(PUSH_PROVIDERS) private readonly push: PushPort[],
    @Inject(PAYMENT_PORT) private readonly payments: PaymentPort,
    @Inject(SCANNER_PORT) private readonly scanner: MalwareScannerPort,
    private readonly quoteAdapters: QuoteAdapterRegistry,
    @Inject(CREDIT_BUREAU_PORT) private readonly creditBureau: CreditBureauPort,
    @Inject(DIGILOCKER_PORT) private readonly digilocker: DigiLockerPort,
    @Inject(PAN_PORT) private readonly panVerify: PanVerificationPort,
    @Inject(VIDEO_KYC_PORT) private readonly videoKyc: VideoKycPort,
    @Inject(PENNY_DROP_PORT) private readonly pennyDrop: PennyDropPort,
    @Inject(AA_PORT) private readonly aggregator: AccountAggregatorPort,
    @Inject(ESIGN_PORT) private readonly esign: ESignPort,
    @Inject(MANDATE_PORT) private readonly mandate: MandatePort,
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    @Inject(OCR_PORT) private readonly ocr: OcrPort,
  ) {}

  /** Health per partner integration from the last 24h of real delivery outcomes. */
  async integrationHealth() {
    const since = new Date(Date.now() - 86_400_000);
    const integrations = await this.prisma.partnerIntegration.findMany({
      include: {
        partner: { select: { id: true, publicId: true, displayName: true, status: true } },
      },
    });
    const stats = await this.prisma.partnerSubmission.groupBy({
      by: ['partnerId', 'status'],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
      _max: { sentAt: true },
    });
    const hooks = await this.prisma.webhookEvent.groupBy({
      by: ['source'],
      where: { source: { startsWith: 'partner:' } },
      _max: { receivedAt: true },
      _count: { _all: true },
    });
    return integrations.map((i) => {
      const rows = stats.filter((s) => s.partnerId === i.partnerId);
      const ok = rows
        .filter((s) => ['SENT', 'ACCEPTED', 'REJECTED'].includes(s.status))
        .reduce((a, s) => a + s._count._all, 0);
      const bad = rows
        .filter((s) => ['FAILED', 'DEAD'].includes(s.status))
        .reduce((a, s) => a + s._count._all, 0);
      const total = ok + bad;
      const lastOk =
        rows
          .map((s) => s._max.sentAt)
          .filter((d): d is Date => !!d)
          .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      let status: Health;
      if (!i.enabled || i.partner.status !== 'APPROVED') status = 'DISABLED';
      else if (total === 0) status = 'IDLE';
      else {
        const rate = ok / total;
        status = rate >= 0.95 ? 'HEALTHY' : rate >= 0.7 ? 'DEGRADED' : 'DOWN';
      }
      const hook = hooks.find((h) => h.source === `partner:${i.partnerId}`);
      return {
        partner: {
          id: i.partner.id,
          publicId: i.partner.publicId,
          name: i.partner.displayName,
          status: i.partner.status,
        },
        kind: i.kind,
        adapter: i.adapter,
        mode: i.mode,
        enabled: i.enabled,
        status,
        last24h: { delivered: ok, failed: bad, successRate: total ? ok / total : null },
        lastSuccessAt: lastOk,
        inboundWebhooks: { total: hook?._count._all ?? 0, lastAt: hook?._max.receivedAt ?? null },
        warnings: [
          ...(i.mode === 'SIMULATOR' && this.env.NODE_ENV === 'production'
            ? ['simulator integration in production']
            : []),
          ...(i.mode === 'LIVE' && !i.secretRef ? ['LIVE without secretRef'] : []),
          ...(i.enabled && !i.webhookSecretEncrypted
            ? ['no webhook secret: inbound partner events will be rejected']
            : []),
        ],
      };
    });
  }

  async systemStatus() {
    const [dbOk, jobCounts, oldest, hookFails, notif] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(
        () => true,
        () => false,
      ),
      this.jobs.stats(),
      this.prisma.job.findFirst({
        where: { status: { in: ['PENDING', 'FAILED'] }, runAt: { lte: new Date() } },
        orderBy: { runAt: 'asc' },
        select: { runAt: true },
      }),
      this.prisma.webhookEvent.count({
        where: {
          receivedAt: { gt: new Date(Date.now() - 3_600_000) },
          result: { in: ['REJECTED', 'STALE'] },
        },
      }),
      this.prisma.notificationLog.groupBy({
        by: ['status'],
        where: { createdAt: { gt: new Date(Date.now() - 86_400_000) } },
        _count: { _all: true },
      }),
    ]);
    const adapters = [
      ...this.sms.map((p) => ({
        kind: 'sms',
        provider: p.provider,
        simulator: p.isSimulator,
      })),
      ...this.email.map((p) => ({
        kind: 'email',
        provider: p.provider,
        simulator: p.provider.startsWith('sim'),
      })),
      ...this.wa.map((p) => ({
        kind: 'whatsapp',
        provider: p.provider,
        simulator: p.isSimulator,
      })),
      ...this.push.map((p) => ({
        kind: 'push',
        provider: p.provider,
        simulator: p.isSimulator,
      })),
      { kind: 'payments', provider: this.payments.provider, simulator: this.payments.isSimulator },
      {
        kind: 'malware-scan',
        provider: this.scanner.provider,
        simulator: this.scanner.provider === 'simulator',
      },
      { kind: 'storage', provider: 'local-disk', simulator: false },
      ...this.quoteAdapters
        .list()
        .filter((a) => a.active)
        .map((a) => ({ kind: 'insurance-quote', provider: a.key, simulator: a.simulator })),
      ...(
        [
          ['credit-bureau', this.creditBureau],
          ['digilocker', this.digilocker],
          ['pan-verification', this.panVerify],
          ['video-kyc', this.videoKyc],
          ['bank-penny-drop', this.pennyDrop],
          ['account-aggregator', this.aggregator],
          ['e-sign', this.esign],
          ['e-mandate', this.mandate],
          ['document-ocr', this.ocr],
        ] as const
      ).map(([kind, p]) => ({ kind, provider: p.provider, simulator: p.isSimulator })),
      { kind: 'chatbot-llm', provider: this.llm.provider, simulator: this.llm.isSimulator },
    ];
    const prod = this.env.NODE_ENV === 'production';
    const warnings: string[] = [];
    if (prod) {
      for (const a of adapters.filter((x) => x.simulator))
        warnings.push(
          a.kind === 'sms'
            ? 'sms: simulator adapter bound in production; no real SMS provider is configured, so customer OTP login is down and nothing real is delivered (set SMS_PROVIDER=msg91)'
            : `${a.kind}: simulator adapter bound in production; nothing real will be delivered`,
        );
      if (!this.env.PAYMENTS_WEBHOOK_SECRET)
        warnings.push('PAYMENTS_WEBHOOK_SECRET is not set: payment confirmations will be rejected');
      if (!this.env.WORKER_ENABLED)
        warnings.push(
          'WORKER_ENABLED=false on this instance: ensure a dedicated worker process is running',
        );
      warnings.push(
        'storage: local disk adapter is bound; production should use an encrypted object store',
      );
    }
    return {
      database: dbOk ? 'ok' : 'down',
      queue: {
        ...jobCounts,
        oldestDueAgeSeconds: oldest
          ? Math.max(0, Math.round((Date.now() - oldest.runAt.getTime()) / 1000))
          : 0,
        workerEnabledHere: this.env.WORKER_ENABLED,
      },
      clickBuffer: { pending: this.clicks.pending(), dropped: this.clicks.dropped },
      webhooks: { problemsLastHour: hookFails },
      notifications24h: Object.fromEntries(notif.map((n) => [n.status, n._count._all])),
      adapters,
      productionReadiness: { environment: this.env.NODE_ENV, ok: warnings.length === 0, warnings },
    };
  }

  async webhookEvents(q: { source?: string; result?: string; page: number; pageSize: number }) {
    const where = { source: q.source ? { startsWith: q.source } : undefined, result: q.result };
    const [data, total] = await Promise.all([
      this.prisma.webhookEvent.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          source: true,
          eventId: true,
          type: true,
          signatureOk: true,
          result: true,
          receivedAt: true,
        },
      }),
      this.prisma.webhookEvent.count({ where }),
    ]);
    return { data, meta: { page: q.page, pageSize: q.pageSize, total } };
  }
}
