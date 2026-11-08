/**
 * LLM port for the grounded assistant. The core never imports a model SDK. Two adapters exist:
 *  - AnthropicLlm: production-shaped, calls the Anthropic Messages API.
 *  - SimulatorLlm: dev/test only. Composes an answer purely from the retrieved chunks (no model, no network).
 *    It is refused in production by validateEnv, flags every result `simulated: true` and is badged in the UI.
 */
export const LLM_PORT = Symbol('LLM_PORT');

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** A retrieved, sanitised knowledge chunk. The simulator composes from these; real adapters get them inside the prompt. */
export interface GroundingChunk {
  /** Short handle used for citations inside the prompt, e.g. "S1". */
  ref: string;
  title: string;
  url: string | null;
  text: string;
  kind: string;
}

export interface LlmRequest {
  system: string;
  messages: LlmMessage[];
  maxTokens: number;
  /** The same chunks the prompt already embeds (needed by the simulator, ignored by real adapters). */
  grounding: GroundingChunk[];
  /** The latest user question (redacted). */
  question: string;
  locale: string;
}

export interface LlmResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  simulated: boolean;
  stopReason?: string;
}

export interface LlmPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  readonly model: string;
  complete(req: LlmRequest): Promise<LlmResult>;
}

/** Any provider failure. The message is generic: provider bodies and keys never reach callers or logs. */
export class LlmUnavailableError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}
