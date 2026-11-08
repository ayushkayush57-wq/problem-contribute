import { SimulatorLlm } from '../src/integrations/llm/simulator.llm';
import { AnswerEngine } from '../src/modules/chatbot/answer-engine';
import { fixtureRetriever, fixtureTools } from '../src/modules/chatbot/eval/fixture-corpus';

async function main() {
  const r = fixtureRetriever();
  const e = new AnswerEngine(r, fixtureTools(), new SimulatorLlm());
  for (const q of process.argv.slice(2)) {
    const hits = await r.search(q, 'en', 4);
    console.log('\n=== ', q);
    for (const h of hits) console.log(h.score.toFixed(2), h.coverage.toFixed(2), h.chunk.sourceId);
    const a = await e.answer({ text: q, history: [], locale: 'en', budgetOk: true });
    console.log(a.behaviour, '\n' + a.text);
  }
}
void main();
