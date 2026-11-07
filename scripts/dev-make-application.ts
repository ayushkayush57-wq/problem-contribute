/**
 * DEV/TEST ONLY helper for E2E: gives an existing customer (by mobile) one open application so the verification
 * journey (KYC, AA, e-sign, mandate) can be exercised without the whole lead/partner flow.
 * Usage: pnpm exec ts-node scripts/dev-make-application.ts <10-digit mobile>   -> prints the application publicId
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PiiService } from '../src/common/crypto/pii.service';
import { publicId } from '../src/common/utils/ids';
import { PrismaService } from '../src/infrastructure/database/prisma.service';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('dev-make-application must not run in production');
  const mobile = process.argv[2];
  if (!mobile) throw new Error('usage: dev-make-application.ts <mobile>');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const prisma = app.get(PrismaService);
  const hash = app.get(PiiService).phone(mobile).hash;
  const customer = await prisma.customer.findUniqueOrThrow({ where: { phoneHash: hash } });
  const cat = await prisma.productCategory.upsert({ where: { key: 'personal_loan' }, update: {}, create: { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' } });
  const partner = await prisma.partner.findFirstOrThrow({ where: { status: 'APPROVED' } });
  const product = await prisma.product.findFirstOrThrow({ where: { partnerId: partner.id } });
  const ver = await prisma.consentVersion.findFirstOrThrow();
  const rec = await prisma.consentRecord.create({ data: { subjectType: 'LEAD', subjectId: 'dev', consentVersionId: ver.id, granted: true, channel: 'WEB' } });
  const lead = await prisma.lead.create({
    data: { publicId: publicId('lead'), customerId: customer.id, categoryId: cat.id, vertical: 'LOAN', source: 'WEB', name: 'Dev Lead', phoneEncrypted: 'dev', phoneHash: `dev:${publicId('h')}`, phoneLast4: mobile.slice(-4), consentRecordId: rec.id },
  });
  const a = await prisma.application.create({
    data: { publicId: publicId('app'), reference: `APP-DEV-${Date.now().toString(36).toUpperCase()}`, leadId: lead.id, customerId: customer.id, productId: product.id, partnerId: partner.id },
  });
  console.log(a.publicId);
  await app.close();
}
void main();
