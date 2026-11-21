/**
 * Local development / E2E ONLY. Refuses to run in production.
 * Seeds three SAMPLE insurers wired to the SIMULATOR quote adapter plus sample catalogue plans, so the quote journey
 * can be exercised end to end. Everything is labelled "[DEV SAMPLE]"; the numbers are invented, not real insurer data.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { ConsentService } from '../src/modules/consent/consent.service';

const TAG = '[DEV SAMPLE] ';
const SOURCE = 'DEV SAMPLE DATA - not real provider terms';
const CATEGORIES: [string, string][] = [
  ['health_insurance', 'Health Insurance'],
  ['term_insurance', 'Term Insurance'],
  ['car_insurance', 'Car Insurance'],
  ['two_wheeler_insurance', 'Two-wheeler Insurance'],
  ['travel_insurance', 'Travel Insurance'],
];
const INSURERS = ['Aster', 'Birch', 'Cedar'];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('seed-dev-quotes must not run in production');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const prisma = app.get(PrismaService);
  const admin = await prisma.user.findFirstOrThrow({
    where: { type: 'STAFF' },
    orderBy: { createdAt: 'asc' },
  });
  for (const [key, name] of CATEGORIES)
    await prisma.productCategory.upsert({
      where: { key },
      update: {},
      create: { key, name, vertical: 'INSURANCE' },
    });
  const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
  const consent = app.get(ConsentService);
  if (!(await consent.currentVersion('QUOTE_PROCESSING')))
    await consent.publishVersion(
      'QUOTE_PROCESSING',
      '[DEV PLACEHOLDER, NOT LEGAL TEXT] I agree that Fincaploan may use the details I enter to request insurance quotes on my behalf and to show me the results. I can withdraw this consent at any time.',
      new Date(),
    );
  await prisma.systemSetting.upsert({
    where: { key: 'compliance.insurance_distribution_enabled' },
    update: { value: true },
    create: { key: 'compliance.insurance_distribution_enabled', value: true },
  });

  let order = 100;
  for (const [i, name] of INSURERS.entries()) {
    const publicId = `prt_devquote${name.toLowerCase()}`;
    const partner = await prisma.partner.upsert({
      where: { publicId },
      update: { status: 'APPROVED' },
      create: {
        publicId,
        legalName: `${TAG}${name} General Insurance`,
        displayName: `${TAG}${name} Insurance`,
        type: 'INSURER',
        status: 'APPROVED',
        coverage: ['IN'],
        approvedAt: new Date(),
        approvedBy: admin.id,
        submittedBy: admin.id,
      },
    });
    await prisma.partnerIntegration.upsert({
      where: { partnerId_kind: { partnerId: partner.id, kind: 'QUOTE' } },
      update: { enabled: true },
      create: {
        partnerId: partner.id,
        kind: 'QUOTE',
        adapter: 'simulator',
        mode: 'SIMULATOR',
        enabled: true,
        config: {},
      },
    });
    const plans: [string, string, string, Record<string, unknown>][] = [
      [
        'health_insurance',
        'HEALTH',
        'Health Shield',
        {
          minCoverMinor: 300_000_00n,
          maxCoverMinor: 100_000_000_00n,
          minEntryAge: 0,
          maxEntryAge: 65,
          networkHospitalCount: 6000 + i * 1500,
          restorationBenefit: i !== 0,
          copayPercent: i === 2 ? 10 : 0,
          preHospDays: 60,
          postHospDays: 90,
          lifelongRenewal: true,
          ayushCovered: i !== 1,
          opdCovered: i === 2,
          maternityCovered: i === 1,
          freeLookDays: 15,
          waitingPeriodDays: 30,
          roomRentLimitText: i === 0 ? 'No cap' : '1% of sum insured',
        },
      ],
      [
        'term_insurance',
        'TERM',
        'Pure Term',
        {
          minCoverMinor: 5_000_000_00n,
          maxCoverMinor: 1_000_000_000_00n,
          minEntryAge: 18,
          maxEntryAge: 65,
          minTermYears: 5,
          maxTermYears: 60,
          smokerDifferentiated: true,
          payoutOptions: ['LUMP_SUM', 'MONTHLY_INCOME'],
          freeLookDays: 30,
        },
      ],
      [
        'car_insurance',
        'CAR',
        'Car Secure',
        {
          networkGarageCount: 3000 + i * 800,
          zeroDepAvailable: i !== 2,
          ncbBps: 5000,
          freeLookDays: 15,
          idvMinMinor: 100_000_00n,
          idvMaxMinor: 5_000_000_00n,
        },
      ],
      [
        'two_wheeler_insurance',
        'TWO_WHEELER',
        'Ride Secure',
        {
          networkGarageCount: 2000 + i * 500,
          zeroDepAvailable: true,
          ncbBps: 5000,
          idvMinMinor: 10_000_00n,
          idvMaxMinor: 500_000_00n,
        },
      ],
      [
        'travel_insurance',
        'TRAVEL',
        'Trip Guard',
        { tripType: 'SINGLE', geography: ['WORLDWIDE_EXCL_US'], freeLookDays: 7 },
      ],
    ];
    for (const [cat, policyType, label, extra] of plans) {
      const kebab = policyType.toLowerCase().replace('_', '-');
      const slug = `dev-quote-${name.toLowerCase()}-${kebab}`;
      if (await prisma.product.findUnique({ where: { slug } })) continue;
      await prisma.product.create({
        data: {
          slug,
          publicId: `prd_dq${name.toLowerCase().slice(0, 3)}${kebab.replace('-', '').slice(0, 5)}${order}`,
          name: `${TAG}${name} ${label}`,
          summary: `${TAG}Illustrative ${policyType.toLowerCase().replace('_', ' ')} plan used only to exercise the quote journey.`,
          categoryId: cats.get(cat)!,
          partnerId: partner.id,
          status: 'PUBLISHED',
          enabled: true,
          publishedAt: new Date(),
          lastVerifiedAt: new Date(),
          sortOrder: order++,
          dataSource: SOURCE,
          isSample: true, // never public: see src/common/sample-products.ts
          createdBy: admin.id,
          updatedBy: admin.id,
          disclaimers: ['Sample data for development only. Not an offer.'],
          insurance: {
            create: {
              policyType,
              claimSettlementRatioBps: 9400 + i * 150,
              csrYear: 2024,
              csrSource: SOURCE,
              ...extra,
            } as never,
          },
        },
      });
    }
  }
  console.log('dev quote insurers and sample plans seeded');
  await app.close();
}
void main();
