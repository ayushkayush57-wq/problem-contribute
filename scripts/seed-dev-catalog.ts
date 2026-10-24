/**
 * Local development / E2E catalogue ONLY. Refuses to run in production.
 * Every record is labelled "[DEV SAMPLE]" and its dataSource says so. These are NOT real lender or insurer terms.
 * Writes directly through Prisma (bypasses maker-checker) so a single dev admin can bootstrap a browsable catalogue.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';

const TAG = '[DEV SAMPLE] ';
const SOURCE = 'DEV SAMPLE DATA - not real provider terms';
const LOANS: [string, string, string, number, number, number, number, number, number][] = [
  // category, loanType, name, minAmt₹, maxAmt₹, minRateBps, maxRateBps, minTenure, maxTenure
  ['personal_loan', 'PERSONAL', 'Instant Personal Loan', 50_000, 2_500_000, 1050, 2400, 12, 60],
  ['personal_loan', 'PERSONAL', 'Salaried Flex Personal Loan', 100_000, 4_000_000, 1100, 1900, 12, 84],
  ['home_loan', 'HOME', 'Home Saver Loan', 500_000, 50_000_000, 850, 1200, 60, 360],
  ['home_loan', 'HOME', 'Green Home Loan', 1_000_000, 75_000_000, 825, 1150, 60, 360],
  ['business_loan', 'BUSINESS', 'MSME Working Capital Loan', 200_000, 20_000_000, 1200, 2200, 12, 60],
  ['education_loan', 'EDUCATION', 'Study Abroad Loan', 300_000, 15_000_000, 950, 1450, 24, 180],
  ['car_loan', 'AUTO', 'New Car Loan', 200_000, 10_000_000, 850, 1300, 12, 84],
  ['gold_loan', 'GOLD', 'Quick Gold Loan', 20_000, 5_000_000, 900, 2100, 3, 36],
];
async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('seed-dev-catalog must not run in production');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const prisma = app.get(PrismaService);
  const admin = await prisma.user.findFirstOrThrow({ where: { type: 'STAFF' }, orderBy: { createdAt: 'asc' } });
  for (const [key, name, vertical] of [['business_loan', 'Business Loan', 'LOAN'], ['education_loan', 'Education Loan', 'LOAN'], ['car_loan', 'Car Loan', 'LOAN'], ['gold_loan', 'Gold Loan', 'LOAN'], ['loan_against_property', 'Loan Against Property', 'LOAN'], ['health_insurance', 'Health Insurance', 'INSURANCE'], ['term_insurance', 'Term Insurance', 'INSURANCE']] as const)
    await prisma.productCategory.upsert({ where: { key }, update: {}, create: { key, name, vertical } });
  const mkPartner = async (publicId: string, displayName: string, type: 'LENDER' | 'INSURER') =>
    prisma.partner.upsert({ where: { publicId }, update: { status: 'APPROVED' }, create: { publicId, legalName: `${TAG}${displayName} Pvt Ltd`, displayName: TAG + displayName, type, status: 'APPROVED', coverage: ['IN'], approvedAt: new Date(), approvedBy: admin.id, submittedBy: admin.id } });
  const lender = await mkPartner('prt_devlender01', 'Sample Lender', 'LENDER');
  const insurer = await mkPartner('prt_devinsurer1', 'Sample Insurer', 'INSURER');
  const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
  const base = { dataSource: SOURCE, lastVerifiedAt: new Date(), status: 'PUBLISHED' as const, enabled: true, publishedAt: new Date(), createdBy: admin.id, updatedBy: admin.id, disclaimers: ['Sample data for development only. Not an offer.'], documentsRequired: ['PAN', 'AADHAAR', 'BANK_STATEMENT'] };
  let order = 0;
  for (const [cat, loanType, name, minA, maxA, minR, maxR, minT, maxT] of LOANS) {
    const slug = `dev-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (await prisma.product.findUnique({ where: { slug } })) continue;
    await prisma.product.create({ data: { ...base, slug, publicId: `prd_${slug.slice(4, 16).replace(/-/g, '')}${order}`, name: TAG + name, summary: `${TAG}Illustrative ${loanType.toLowerCase()} loan record for UI development.`, benefits: ['Digital application', 'Flexible tenure'], sortOrder: order++, categoryId: cats.get(cat)!, partnerId: lender.id, loan: { create: { loanType, minAmountMinor: BigInt(minA) * 100n, maxAmountMinor: BigInt(maxA) * 100n, minRateBps: minR, maxRateBps: maxR, minTenureMonths: minT, maxTenureMonths: maxT, processingFeeBpsMin: 50, processingFeeBpsMax: 200, employmentTypes: ['SALARIED', 'SELF_EMPLOYED'], supportedCities: [] } }, faqs: [{ q: 'Is this a real offer?', a: 'No. This is development sample data.' }] } });
  }
  for (const [cat, policyType, name] of [['health_insurance', 'HEALTH', 'Family Health Cover'], ['term_insurance', 'TERM', 'Pure Term Plan']] as const) {
    const slug = `dev-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (await prisma.product.findUnique({ where: { slug } })) continue;
    await prisma.product.create({ data: { ...base, slug, publicId: `prd_${slug.slice(4, 16).replace(/-/g, '')}${order}`, name: TAG + name, summary: `${TAG}Illustrative ${policyType.toLowerCase()} insurance record.`, sortOrder: order++, categoryId: cats.get(cat)!, partnerId: insurer.id, insurance: { create: { policyType, minCoverMinor: 500_000_00n, maxCoverMinor: 10_000_000_00n, minEntryAge: 18, maxEntryAge: 65, waitingPeriodDays: 30, exclusions: ['Pre-existing conditions during the waiting period'], premiumNote: 'Premium depends on an insurer quote.' } } } });
  }
  // Dev only: make insurance browsable so those screens can be exercised.
  await prisma.systemSetting.upsert({ where: { key: 'compliance.insurance_distribution_enabled' }, update: { value: true }, create: { key: 'compliance.insurance_distribution_enabled', value: true } });
  console.log('dev catalogue seeded');
  await app.close();
}
void main();
