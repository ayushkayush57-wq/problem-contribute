import { BadGatewayException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { SmsPort } from '../ports';

/**
 * MSG91 SMS adapter (India, DLT-compliant) over the documented Flow API:
 *   POST {base}/api/v5/flow/   headers: authkey, accept, content-type
 *   body { template_id, short_url: "0", recipients: [{ mobiles: "91XXXXXXXXXX", <variable>: <value> }] }
 *   success: { "type": "success", "message": "<request id>" }
 *
 * Why MSG91: Indian mobile numbers need a DLT-registered sender + template (TRAI); MSG91 is DLT-integrated, has a plain
 * JSON/HTTPS API with a header API key (the key never appears in a URL, so it cannot land in access logs), and needs no
 * SDK. Twilio would route Indian traffic through its own DLT onboarding and costs more per message.
 *
 * NOT verified against the live provider: this was written to the published API contract and exercised only against a
 * mocked HTTP layer. Validate with a real auth key and an approved DLT template before relying on it.
 *
 * Safety properties (all covered by test/unit/msg91.spec.ts):
 *  - the auth key is a private field: never serialised, logged, put in a URL, or echoed in an error;
 *  - the OTP and provider response bodies are never logged; phone numbers are masked;
 *  - one attempt with a hard timeout. Sends are not idempotent at the provider, so the only retry is for failures
 *    that prove the request never left this host (DNS/refused connection);
 *  - every failure maps to a generic 503/502: no provider message, status text or credential reaches the caller.
 */
export interface Msg91Options {
  authKey: string;
  otpTemplateId: string;
  /** Template variable that carries the code (the ##var## name in the DLT template). */
  otpVariable: string;
  /** Optional template for free-text notifications; without it `send()` fails closed. */
  genericTemplateId?: string;
  genericVariable: string;
  baseUrl: string;
  timeoutMs: number;
  /** Injected for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

const NEVER_SENT = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN']);

export function maskPhone(to: string): string {
  return `******${to.slice(-4)}`;
}

export class Msg91Sms implements SmsPort {
  readonly provider = 'msg91';
  readonly isSimulator = false;
  private readonly log = new Logger('Msg91Sms');
  readonly #authKey: string;
  private readonly o: Omit<Msg91Options, 'authKey'>;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: Msg91Options) {
    const { authKey, ...rest } = opts;
    if (!authKey) throw new Error('MSG91 auth key is required');
    this.#authKey = authKey;
    this.o = rest;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  sendOtp(
    to: string,
    code: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }> {
    void ctx; // MSG91's Flow API has no idempotency key; duplicates are prevented by never retrying ambiguous failures
    return this.flow(this.o.otpTemplateId, to, this.o.otpVariable, code);
  }

  async send(
    to: string,
    text: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }> {
    void ctx;
    if (!this.o.genericTemplateId) {
      this.log.error('free-text SMS requested but MSG91_GENERIC_TEMPLATE_ID is not configured');
      throw new ServiceUnavailableException('SMS delivery is unavailable');
    }
    return this.flow(this.o.genericTemplateId, to, this.o.genericVariable, text);
  }

  private async flow(
    templateId: string,
    to: string,
    variable: string,
    value: string,
  ): Promise<{ providerRef: string }> {
    const masked = maskPhone(to);
    const body = JSON.stringify({
      template_id: templateId,
      short_url: '0',
      recipients: [{ mobiles: `91${to}`, [variable]: value }],
    });
    const url = new URL('/api/v5/flow/', this.o.baseUrl).toString();
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            authkey: this.#authKey,
            accept: 'application/json',
            'content-type': 'application/json',
          },
          body,
          redirect: 'error', // a redirect could forward the key to another host
          signal: AbortSignal.timeout(this.o.timeoutMs),
        });
      } catch (e) {
        const err = e as { name?: string; cause?: { code?: string } };
        const code = err.cause?.code;
        if (attempt === 1 && code && NEVER_SENT.has(code)) continue; // provably not delivered: safe to retry once
        const timeout = err.name === 'TimeoutError' || err.name === 'AbortError';
        this.log.warn(`msg91 ${timeout ? 'timeout' : 'network error'} to=${masked}`);
        throw new ServiceUnavailableException('SMS delivery is temporarily unavailable');
      }
      let parsed: { type?: unknown; message?: unknown } = {};
      try {
        parsed = JSON.parse(await res.text()) as typeof parsed;
      } catch {
        // non-JSON body: treated as a provider failure below
      }
      if (!res.ok || parsed.type !== 'success') {
        // Only the HTTP status is logged: provider messages can echo numbers or template contents.
        this.log.error(`msg91 rejected the request status=${res.status} to=${masked}`);
        throw new BadGatewayException('SMS delivery failed');
      }
      const ref = typeof parsed.message === 'string' ? parsed.message.slice(0, 64) : 'msg91';
      this.log.log(`msg91 accepted to=${masked} ref=${ref}`);
      return { providerRef: ref };
    }
  }
}
