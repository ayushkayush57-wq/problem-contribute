import { composeExtractive } from '../../modules/chatbot/composer';
import { hasDevanagari } from '../../modules/chatbot/guardrails';
import { LlmPort, LlmRequest, LlmResult } from './llm.port';

/**
 * DEV/TEST ONLY. No model: the "answer" is sentences copied from the retrieved chunks, so it is deterministic and can
 * never invent a fact. Every result is `simulated: true`; validateEnv refuses LLM_PROVIDER=simulator in production,
 * the admin System page lists it, and the chat widget shows a "Simulated assistant" badge.
 */
export class SimulatorLlm implements LlmPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  readonly model = 'simulator-extractive-v1';

  complete(req: LlmRequest): Promise<LlmResult> {
    const locale = req.locale
      ? req.locale === 'hi'
        ? 'hi'
        : 'en'
      : hasDevanagari(req.question)
        ? 'hi'
        : 'en';
    const text = req.grounding.length
      ? composeExtractive(req.question, req.grounding, locale)
      : 'NOT_IN_SOURCES';
    return Promise.resolve({
      text,
      model: this.model,
      inputTokens: Math.ceil((req.system.length + req.question.length) / 4),
      outputTokens: Math.ceil(text.length / 4),
      simulated: true,
      stopReason: 'simulated',
    });
  }
}
