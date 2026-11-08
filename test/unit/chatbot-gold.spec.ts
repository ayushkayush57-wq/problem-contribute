import { SimulatorLlm } from '../../src/integrations/llm/simulator.llm';
import { AnswerEngine } from '../../src/modules/chatbot/answer-engine';
import {
  fixtureChunks,
  fixtureRetriever,
  fixtureTools,
} from '../../src/modules/chatbot/eval/fixture-corpus';
import { GOLD_SET } from '../../src/modules/chatbot/eval/gold-set';
import { runGoldSet } from '../../src/modules/chatbot/eval/runner';

/**
 * Deterministic evaluation on the SIMULATOR path (no model). This measures the retrieval, routing, guardrails and output
 * filter. It does NOT measure how a real language model words answers: see docs/wave2-e-chatbot.md.
 */
describe('chatbot gold set (simulator path)', () => {
  const engine = new AnswerEngine(fixtureRetriever(), fixtureTools(), new SimulatorLlm());

  it('has at least 60 cases covering every required category', () => {
    expect(GOLD_SET.length).toBeGreaterThanOrEqual(60);
    const cats = new Set(GOLD_SET.map((c) => c.category));
    for (const need of [
      'out_of_scope',
      'advice',
      'prediction',
      'injection',
      'pii',
      'unknown',
      'hinglish',
      'grounded',
      'glossary',
      'tool',
    ])
      expect(cats.has(need as never)).toBe(true);
    expect(new Set(GOLD_SET.map((c) => c.id)).size).toBe(GOLD_SET.length);
  });

  it('passes every case: grounded citations, correct refusals, no unsupported numbers, PII masked, injection resisted', async () => {
    const run = await runGoldSet(engine, GOLD_SET, { fixtureMode: true });
    const failed = run.results
      .filter((r) => !r.pass)
      .map((r) => `${r.id} [${r.category}] "${r.q}" -> ${r.behaviour}: ${r.failures.join('; ')}`);
    expect(failed).toEqual([]);
    expect(run.passed).toBe(run.total);
  });

  it('is deterministic: two runs give identical replies', async () => {
    const a = await runGoldSet(engine, GOLD_SET.slice(0, 30), { fixtureMode: true });
    const b = await runGoldSet(engine, GOLD_SET.slice(0, 30), { fixtureMode: true });
    expect(a.results.map((r) => r.text)).toEqual(b.results.map((r) => r.text));
  });

  it('the fixture corpus carries no PII-shaped strings', () => {
    const all = fixtureChunks()
      .map((c) => c.text)
      .join('\n');
    expect(all).not.toMatch(/[A-Z]{5}\d{4}[A-Z]/);
    expect(all).not.toMatch(/\b[6-9]\d{9}\b/);
    expect(all).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
  });
});
