/**
 * Creates the minimum catalog + campaign + tracking link a load test needs, in a DEVELOPMENT database.
 * Refuses production and any database whose name does not look like a throwaway one.
 * Prints JSON: { slug, trackingCode, consentVersions }.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { ConsentService } from '../src/modules/consent/consent.service';
import { AccessControlService } from '../src/modules/access-control/access-control.service';
import { publicId } from '../src/common/utils/ids';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? '';
  if (process.env.NODE_ENV === 'production' || !/\/(fin|fin_test|fin_load|fin_dev)(\?|$)/.test(url)) throw new Error('refusing to seed this database');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const prisma = app.get(PrismaService);
  await app.get(AccessControlService).seedSystemRoles();
  const consent = app.get(ConsentService);
  for (const p of ['LEAD_SUBMISSION', 'PARTNER_SHARING']) if (!(await consent.currentVersion(p))) await consent.publishVersion(p, `[LOAD TEST PLACEHOLDER] ${p} text for load testing only`, new Date());
  const cat = await prisma.productCategory.upsert({ where: { key: 'personal_loan' }, update: {}, create: { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' } });
  const admin = await prisma.user.upsert({ where: { email: 'loadtest@example.test' }, update: {}, create: { type: 'STAFF', email: 'loadtest@example.test', fullName: 'Load Test' } });
  const partner = await prisma.partner.upsert({ where: { publicId: 'prt_loadtest' }, update: { status: 'APPROVED' }, create: { publicId: 'prt_loadtest', legalName: 'Load Test Bank', displayName: 'Load Test Bank', type: 'LENDER', status: 'APPROVED', coverage: ['IN'] } });
  const slug = 'loadtest-personal-loan';
  const product = await prisma.product.upsert({
    where: { slug }, update: { status: 'PUBLISHED', enabled: true },
    create: { publicId: publicId('prd'), slug, name: 'Load Test Personal Loan', summary: 'Synthetic product', categoryId: cat.id, partnerId: partner.id, status: 'PUBLISHED', publishedAt: new Date(), dataSource: 'synthetic', lastVerifiedAt: new Date(), disclaimers: ['synthetic'], createdBy: admin.id, updatedBy: admin.id, loan: { create: { loanType: 'PERSONAL', minAmountMinor: 5_000_000n, maxAmountMinor: 500_000_000n, minRateBps: 1050, maxRateBps: 2400 } } },
  });
  const pubUser = await prisma.user.upsert({ where: { email: 'loadpub@example.test' }, update: {}, create: { type: 'AFFILIATE', email: 'loadpub@example.test', fullName: 'Load Pub' } });
  const publisher = await prisma.publisher.upsert({ where: { userId: pubUser.id }, update: { status: 'ACTIVE' }, create: { publicId: 'aff_loadtest', userId: pubUser.id, type: 'AFFILIATE', status: 'ACTIVE', displayName: 'Load Pub', termsVersion: '2026-01', termsAcceptedAt: new Date() } });
  const camp = await prisma.campaign.upsert({
    where: { code: 'LOADTEST' }, update: { status: 'ACTIVE', endsAt: new Date(Date.now() + 30 * 86_400_000) },
    create: { publicId: 'cmp_loadtest', code: 'LOADTEST', name: 'Load test', ownerId: admin.id, status: 'ACTIVE', startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 30 * 86_400_000), qualifyingEvent: 'PARTNER_CONFIRMED', products: { create: [{ productId: product.id }] }, landingPages: { create: [{ path: '/personal-loan', label: 'PL' }] } },
    include: { landingPages: true },
  });
  const lp = await prisma.campaignLandingPage.findFirstOrThrow({ where: { campaignId: camp.id } });
  const part = await prisma.campaignParticipant.upsert({ where: { campaignId_publisherId: { campaignId: camp.id, publisherId: publisher.id } }, update: { status: 'APPROVED' }, create: { campaignId: camp.id, publisherId: publisher.id, status: 'APPROVED' } });
  const link = (await prisma.trackingLink.findFirst({ where: { participantId: part.id, status: 'ACTIVE' } })) ?? (await prisma.trackingLink.create({ data: { publicCode: 'LoadTest01', participantId: part.id, campaignId: camp.id, publisherId: publisher.id, landingPageId: lp.id } }));
  const v = await consent.currentVersion('LEAD_SUBMISSION');
  console.log(JSON.stringify({ slug, trackingCode: link.publicCode, leadConsentVersion: v?.version }));
  await app.close();
}
void main();
