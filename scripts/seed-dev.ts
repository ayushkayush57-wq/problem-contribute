/**
 * Local development data ONLY. Refuses to run in production.
 * Consent texts below are placeholders, NOT legal text; counsel must supply real wording.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { AccessControlService } from '../src/modules/access-control/access-control.service';
import { ConsentService } from '../src/modules/consent/consent.service';
import { PrismaService } from '../src/infrastructure/database/prisma.service';

const PLACEHOLDER = '[DEV PLACEHOLDER - NOT LEGAL TEXT] ';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('seed-dev must not run in production');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  await app.get(AccessControlService).seedSystemRoles();
  const consent = app.get(ConsentService);
  const prisma = app.get(PrismaService);
  const texts: Record<string, string> = {
    LEAD_SUBMISSION: 'I agree that my details may be used to process my enquiry and contact me about it.',
    PARTNER_SHARING: 'I agree that my details may be shared with the selected provider to process my enquiry.',
    MARKETING_COMMS: 'I agree to receive promotional communication. I can withdraw at any time.',
    ELIGIBILITY_PROCESSING: 'I agree that the details I enter may be processed to check which loans I may be eligible for. This is not a credit check.',
  };
  for (const [purpose, text] of Object.entries(texts)) {
    if (!(await consent.currentVersion(purpose))) await consent.publishVersion(purpose, PLACEHOLDER + text, new Date());
  }
  for (const [key, name, vertical] of [['personal_loan', 'Personal Loan', 'LOAN'], ['home_loan', 'Home Loan', 'LOAN'], ['term_insurance', 'Term Insurance', 'INSURANCE'], ['health_insurance', 'Health Insurance', 'INSURANCE']] as const) {
    await prisma.productCategory.upsert({ where: { key }, update: {}, create: { key, name, vertical } });
  }
  console.log('dev seed complete');
  await app.close();
}
void main();
