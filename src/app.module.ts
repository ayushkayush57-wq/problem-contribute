import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { randomUUID } from 'node:crypto';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './infrastructure/database/database.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { Env } from './config/env';
import { APP_ENV } from './config/config.module';
import { AccessControlModule } from './modules/access-control/access-control.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { ConsentModule } from './modules/consent/consent.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { FeatureFlagsModule } from './modules/feature-flags/feature-flags.module';
import { SettingsModule } from './modules/settings/settings.module';
import { JobsModule } from './infrastructure/jobs/jobs.module';
import { CalculatorsModule } from './modules/calculators/calculators.module';
import { PartnersModule } from './modules/partners/partners.module';
import { CatalogDataModule } from './modules/catalog-data/catalog-data.module';
import { ApplyModule } from './modules/apply/apply.module';
import { DisputesModule } from './modules/disputes/disputes.module';
import { PublicFeaturesModule } from './modules/public-features/public-features.module';
import { SeoModule } from './modules/seo/seo.module';
import { TodayModule } from './modules/today/today.module';
import { ProductsModule } from './modules/products/products.module';
import { EligibilityModule } from './modules/eligibility/eligibility.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { CustomersModule } from './modules/customers/customers.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { LeadsModule } from './modules/leads/leads.module';
import { HooksModule } from './common/hooks/hooks.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { PublishersModule } from './modules/publishers/publishers.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { CommissionsModule } from './modules/commissions/commissions.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { FilesModule } from './common/files/files.module';
import { CmsModule } from './modules/cms/cms.module';
import { GlossaryModule } from './modules/glossary/glossary.module';
import { RatesModule } from './modules/rates/rates.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SupportModule } from './modules/support/support.module';
import { ImportsModule } from './modules/imports/imports.module';
import { ExportsModule } from './modules/exports/exports.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { ObservabilityModule } from './infrastructure/observability/observability.module';
import { CacheModule } from './infrastructure/cache/cache.module';
import { CACHE_PORT, CachePort } from './infrastructure/cache/cache.port';
import { CacheThrottlerStorage } from './infrastructure/cache/cache.service';
import { RetentionModule } from './modules/retention/retention.module';
import { HealthModule } from './modules/health/health.module';
import { UsersModule } from './modules/users/users.module';
import { PartnerPortalModule } from './modules/partner-portal/partner-portal.module';
import { ProductAnalyticsModule } from './modules/product-analytics/product-analytics.module';
import { PostbacksModule } from './modules/postbacks/postbacks.module';
import { CxModule } from './modules/cx/cx.module';
import { InsuranceQuotesModule } from './modules/insurance-quotes/insurance-quotes.module';
import { LockerModule } from './modules/locker/locker.module';
import { AdvisorModule } from './modules/advisor/advisor.module';
import { FraudModule } from './modules/fraud/fraud.module';
import { OcrModule } from './integrations/ocr/ocr.module';
import { VaultModule } from './modules/vault/vault.module';
import { CoApplicantModule } from './modules/co-applicant/co-applicant.module';
import { EmployerVerificationModule } from './modules/employer-verification/employer-verification.module';
import { VendorPortsModule } from './integrations/vendor-ports.module';
import { CreditModule } from './modules/credit/credit.module';
import { ErasureModule } from './modules/erasure/erasure.module';
import { ApplicationJourneyModule } from './modules/application-journey/application-journey.module';
import { LlmModule } from './integrations/llm/llm.module';
import { ChatbotModule } from './modules/chatbot/chatbot.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        genReqId: (req, res) => {
          const incoming = req.headers['x-request-id'];
          const id =
            typeof incoming === 'string' && incoming.length <= 128 ? incoming : randomUUID();
          res.setHeader('x-request-id', id);
          return id;
        },
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            // per-quote bearer token (see insurance-quotes): never log it
            'req.headers["x-quote-token"]',
            'res.headers["set-cookie"]',
            // route params can carry bearer-style values (signed file tokens); the URL itself is redacted below
            'req.params',
          ],
          censor: '[REDACTED]',
        },
        serializers: {
          // A signed file link is a bearer credential for the file: keep it out of access logs.
          req: pino.stdSerializers.wrapRequestSerializer((r) => ({
            ...r,
            url:
              typeof r.url === 'string'
                ? r.url.replace(/(\/files\/)[^/?#]+/i, '$1[REDACTED]')
                : r.url,
          })),
        },
        autoLogging: { ignore: (req) => req.url?.includes('/health/') ?? false },
      },
    }),
    ThrottlerModule.forRootAsync({
      imports: [CacheModule],
      inject: [APP_ENV, CACHE_PORT],
      useFactory: (env: Env, cache: CachePort) => ({
        throttlers: [{ ttl: 60_000, limit: env.THROTTLE_DEFAULT_PER_MINUTE }],
        // shared counters across instances when Redis is configured; Nest's own per-process store otherwise
        ...(cache.kind === 'redis' ? { storage: new CacheThrottlerStorage(cache) } : {}),
      }),
    }),
    DatabaseModule,
    CacheModule,
    ObservabilityModule,
    CryptoModule,
    AuditModule,
    AccessControlModule,
    AuthModule,
    UsersModule,
    ConsentModule,
    ApprovalsModule,
    SettingsModule,
    FeatureFlagsModule,
    DashboardModule,
    JobsModule,
    HooksModule,
    FilesModule,
    IntegrationsModule,
    VendorPortsModule,
    CustomersModule,
    ApplicationsModule,
    LeadsModule,
    PublishersModule,
    CampaignsModule,
    TrackingModule,
    CommissionsModule,
    PayoutsModule,
    CmsModule,
    GlossaryModule,
    RatesModule,
    NotificationsModule,
    SupportModule,
    ImportsModule,
    ExportsModule,
    AnalyticsModule,
    RetentionModule,
    CalculatorsModule,
    PartnersModule,
    ProductsModule,
    CatalogDataModule,
    TodayModule,
    ApplyModule,
    DisputesModule,
    SeoModule,
    PublicFeaturesModule,
    CxModule,
    CreditModule,
    ApplicationJourneyModule,
    EligibilityModule,
    HealthModule,
    PartnerPortalModule,
    ProductAnalyticsModule,
    PostbacksModule,
    InsuranceQuotesModule,
    LockerModule,
    AdvisorModule,
    FraudModule,
    LlmModule,
    ChatbotModule,
    ErasureModule,
    OcrModule,
    VaultModule,
    CoApplicantModule,
    EmployerVerificationModule,
  ],
  // order matters: throttle -> authenticate -> authorize
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
