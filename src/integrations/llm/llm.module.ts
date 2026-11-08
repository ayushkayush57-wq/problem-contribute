import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { readSecret } from '../vendor-http';
import { AnthropicLlm } from './anthropic.llm';
import { LLM_PORT, LlmPort } from './llm.port';
import { SimulatorLlm } from './simulator.llm';

/** The only selection point for the chatbot model. validateEnv has already rejected the simulator in production. */
export function buildLlm(env: Env): LlmPort {
  if (env.LLM_PROVIDER === 'anthropic') {
    const apiKey = readSecret(env.ANTHROPIC_API_KEY, env.ANTHROPIC_API_KEY_FILE);
    if (!apiKey) throw new Error('anthropic is not fully configured');
    return new AnthropicLlm({
      apiKey,
      baseUrl: env.ANTHROPIC_BASE_URL,
      model: env.CHATBOT_MODEL,
      timeoutMs: env.CHATBOT_TIMEOUT_MS,
      retries: env.CHATBOT_RETRIES,
    });
  }
  return new SimulatorLlm();
}

@Global()
@Module({
  providers: [{ provide: LLM_PORT, inject: [APP_ENV], useFactory: buildLlm }],
  exports: [LLM_PORT],
})
export class LlmModule {}
