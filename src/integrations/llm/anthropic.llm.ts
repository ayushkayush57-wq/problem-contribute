import { Logger } from '@nestjs/common';
import { LlmPort, LlmRequest, LlmResult, LlmUnavailableError } from './llm.port';

export interface AnthropicOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  retries: number;
  fetchImpl?: typeof fetch;
}

interface MessagesResponse {
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  stop_reason?: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Anthropic Messages API over HTTPS (no SDK dependency: one POST, fully testable with an injected fetch).
 * The API key is a private field and travels only in the `x-api-key` header. Retries on 429/5xx/network errors with
 * exponential backoff (honouring a short `retry-after`); every failure surfaces as a generic LlmUnavailableError.
 * Output length is capped by `max_tokens`; spend is capped by the caller's daily token/cost budget.
 */
export class AnthropicLlm implements LlmPort {
  readonly provider = 'anthropic';
  readonly isSimulator = false;
  readonly model: string;
  private readonly log = new Logger('Llm:anthropic');
  readonly #apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(o: AnthropicOptions) {
    if (!o.apiKey) throw new Error('anthropic: API key is required');
    if (!o.baseUrl.startsWith('https://')) throw new Error('anthropic: base URL must be https');
    this.#apiKey = o.apiKey;
    this.baseUrl = o.baseUrl.replace(/\/+$/, '');
    this.model = o.model;
    this.timeoutMs = o.timeoutMs;
    this.retries = o.retries;
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    const body = JSON.stringify({
      model: this.model,
      max_tokens: req.maxTokens,
      temperature: 0.1,
      system: req.system,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    });
    let lastStatus = 0;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      let retryAfterMs = 0;
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/v1/messages`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': this.#apiKey,
            'anthropic-version': '2023-06-01',
          },
          body,
          signal: ctl.signal,
        });
        lastStatus = res.status;
        if (res.ok) {
          const json = (await res.json()) as MessagesResponse;
          const text = (json.content ?? [])
            .filter((b) => b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text)
            .join('');
          if (!text.trim()) throw new LlmUnavailableError('empty completion');
          return {
            text,
            model: this.model,
            inputTokens: json.usage?.input_tokens ?? 0,
            outputTokens: json.usage?.output_tokens ?? 0,
            simulated: false,
            stopReason: json.stop_reason,
          };
        }
        const ra = Number(res.headers.get('retry-after'));
        retryAfterMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : 0;
        if (res.status !== 429 && res.status < 500)
          throw new LlmUnavailableError(`provider rejected the request (${res.status})`);
      } catch (e) {
        if (e instanceof LlmUnavailableError) {
          this.log.warn(`anthropic call failed: ${e.message}`);
          throw e;
        }
        // network error / abort / 429 / 5xx: retry
      } finally {
        clearTimeout(timer);
      }
      if (attempt < this.retries) await sleep(Math.max(retryAfterMs, 250 * 2 ** attempt));
    }
    this.log.warn(`anthropic unavailable after retries (last status ${lastStatus || 'none'})`);
    throw new LlmUnavailableError('assistant model unavailable', true);
  }
}
