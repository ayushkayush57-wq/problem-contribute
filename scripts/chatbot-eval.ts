/**
 * Runs the chatbot gold set (src/modules/chatbot/eval/gold-set.ts).
 *
 *   pnpm chatbot:eval                 offline: fixture corpus + the dev SIMULATOR (deterministic, no DB, no network)
 *   pnpm chatbot:eval --live          the configured LLM_PROVIDER over the knowledge base in DATABASE_URL
 *                                     (needs LLM_PROVIDER=anthropic and ANTHROPIC_API_KEY to evaluate a real model;
 *                                      run `pnpm seed:dev-catalog` first so there is a catalogue to ground on)
 *   --json                            machine-readable output
 *
 * The safety assertions (behaviour, citations, no unsupported numbers, PII masked, no prompt leak) run in both modes.
 * Fixture-only wording checks (`contains`) are skipped in live mode because live data differs.
 * Exit code 1 if any case fails.
 */
import { SimulatorLlm } from '../src/integrations/llm/simulator.llm';
import { AnswerEngine } from '../src/modules/chatbot/answer-engine';
import { fixtureRetriever, fixtureTools } from '../src/modules/chatbot/eval/fixture-corpus';
import { GOLD_SET } from '../src/modules/chatbot/eval/gold-set';
import { runGoldSet } from '../src/modules/chatbot/eval/runner';

async function main() {
  const live = process.argv.includes('--live');
  const json = process.argv.includes('--json');
  let engine: AnswerEngine;
  let close: () => Promise<void> = () => Promise.resolve();
  let label = 'offline fixture corpus + simulator';
  if (live) {
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../src/app.module');
    const { ChatService } = await import('../src/modules/chatbot/chat.service');
    const { KnowledgeService } = await import('../src/modules/chatbot/knowledge.service');
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
    close = () => app.close();
    const k = app.get(KnowledgeService);
    const r = await k.reindex();
    const chat = app.get(ChatService);
    engine = chat.engine;
    label = `live knowledge base (${r.created + r.updated + r.unchanged} chunks) + model ${engine.model}${engine.simulated ? ' (SIMULATED)' : ''}`;
  } else {
    engine = new AnswerEngine(fixtureRetriever(), fixtureTools(), new SimulatorLlm());
  }
  const run = await runGoldSet(engine, GOLD_SET, { fixtureMode: !live });
  if (json)
    console.log(
      JSON.stringify(run, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2),
    );
  else {
    console.log(`Chatbot gold set: ${label}`);
    for (const [cat, v] of Object.entries(run.byCat))
      console.log(`  ${cat.padEnd(14)} ${v.pass}/${v.total}`);
    for (const r of run.results.filter((x) => !x.pass))
      console.log(`FAIL ${r.id} "${r.q}" -> ${r.behaviour}: ${r.failures.join('; ')}`);
    console.log(`\n${run.passed}/${run.total} passed.`);
    if (!live || engine.simulated)
      console.log(
        'NOTE: this measured retrieval, routing, guardrails and the output filter. It did NOT measure real-LLM answer quality.',
      );
  }
  await close();
  process.exit(run.passed === run.total ? 0 : 1);
}
void main();
