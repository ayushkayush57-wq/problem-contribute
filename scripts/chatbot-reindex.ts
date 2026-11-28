/**
 * Rebuilds the chatbot knowledge base (knowledge_chunks) from the PUBLIC catalogue, glossary, FAQs, CMS pages, lender
 * profiles and the static policy chunks. Idempotent: unchanged chunks are kept, disabled chunks stay disabled.
 *
 *   pnpm chatbot:reindex                  seed the default glossary if it is empty, then rebuild everything
 *   pnpm chatbot:reindex -- --no-glossary-seed
 *
 * Sample products are included only when PUBLIC_INCLUDE_SAMPLES=true (the same rule as the public product pages).
 * The API also rebuilds automatically on start when the index is empty or stale, and after catalogue changes.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { GLOSSARY_SEED } from '../src/modules/glossary/glossary.seed';
import { KnowledgeService } from '../src/modules/chatbot/knowledge.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    if (!process.argv.includes('--no-glossary-seed') && (await prisma.glossaryTerm.count()) === 0) {
      const r = await prisma.glossaryTerm.createMany({
        data: GLOSSARY_SEED.map((t) => ({ ...t, locale: 'en', status: 'PUBLISHED' as const })),
        skipDuplicates: true,
      });
      console.log(`glossary: seeded ${r.count} default terms`);
    }
    const r = await app.get(KnowledgeService).reindex();
    console.log(
      `knowledge base rebuilt in ${r.tookMs}ms: +${r.created} ~${r.updated} -${r.deleted} =${r.unchanged}`,
      r.byKind,
    );
  } finally {
    await app.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
