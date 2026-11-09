import { readFileSync } from 'node:fs';
import { currentRequestId } from '../common/request-context';
import { BadGatewayException, Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * Minimal JSON-over-HTTPS client shared by the production adapter skeletons (credit bureau, KYC family, AA, e-sign,
 * e-mandate). Safety properties: the API key is a private field (never serialised, logged, put in a URL or echoed in
 * an error); one attempt with a hard timeout (vendor calls are not assumed idempotent); provider bodies and statuses
 * never reach the caller: every failure maps to a generic 502/503.
 */
export interface VendorHttpOptions {
  name: string;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** Reads a secret from `value`, or from the file at `file` (Docker/Kubernetes secret mount). The file wins. */
export function readSecret(
  value: string | undefined,
  file: string | undefined,
): string | undefined {
  if (file) return readFileSync(file, 'utf8').trim();
  return value;
}

export class VendorHttp {
  private readonly log: Logger;
  readonly #apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(o: VendorHttpOptions) {
    if (!o.apiKey) throw new Error(`${o.name}: API key is required`);
    if (!o.baseUrl.startsWith('https://')) throw new Error(`${o.name}: base URL must be https`);
    this.log = new Logger(`Vendor:${o.name}`);
    this.#apiKey = o.apiKey;
    this.baseUrl = o.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = o.timeoutMs;
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#apiKey}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
          // lets the vendor's logs be matched with ours; the id is random, carries no personal data
          ...(currentRequestId() ? { 'x-request-id': currentRequestId()! } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      // Never log the request (it carries identity data); the error name is enough to triage.
      this.log.warn(`${method} ${path} failed: ${e instanceof Error ? e.name : 'error'}`);
      throw new ServiceUnavailableException('The verification provider is unavailable');
    }
    if (!res.ok) {
      this.log.warn(`${method} ${path} returned ${res.status}`);
      throw new BadGatewayException('The verification provider rejected the request');
    }
    try {
      return (await res.json()) as T;
    } catch {
      throw new BadGatewayException('The verification provider returned an unreadable response');
    }
  }
}
