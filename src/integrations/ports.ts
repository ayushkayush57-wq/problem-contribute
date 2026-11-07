/** Ports: the core never imports vendor SDKs, only these interfaces. */

export interface SmsPort {
  readonly provider: string;
  /** True for dev/test adapters that deliver nothing. Surfaced in system status; production readiness flags it. */
  readonly isSimulator: boolean;
  /** Free-text SMS (notifications). DLT-regulated providers may only support pre-registered templates. */
  send(to: string, text: string, ctx: { idempotencyKey: string }): Promise<{ providerRef: string }>;
  /**
   * One-time login code. Adapters own the wording/template so DLT-registered templates can be used; the code is a
   * secret and must never be logged. `to` is the normalised 10-digit Indian mobile.
   */
  sendOtp(
    to: string,
    code: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }>;
}
export const SMS_PORT = Symbol('SMS_PORT');

export interface LeadSubmissionRequest {
  idempotencyKey: string;
  partnerId: string;
  leadRef: string;
  /** Only fields allowed by the integration's field list. */
  payload: Record<string, string | number | null>;
  config: Record<string, unknown>;
}
export interface LeadSubmissionResult {
  accepted: boolean;
  partnerRef: string;
}
export interface LeadSubmissionPort {
  readonly key: string;
  readonly isSimulator: boolean;
  submit(req: LeadSubmissionRequest, opts: { timeoutMs: number }): Promise<LeadSubmissionResult>;
}

export interface StoragePort {
  put(key: string, data: Buffer): Promise<void>;
  /** Streams large objects without buffering them in memory. */
  putStream(key: string, data: import('node:stream').Readable): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
export const STORAGE_PORT = Symbol('STORAGE_PORT');

export type ScanResult = 'CLEAN' | 'INFECTED' | 'UNAVAILABLE';
export interface MalwareScannerPort {
  readonly provider: string;
  scan(data: Buffer): Promise<ScanResult>;
}
export const SCANNER_PORT = Symbol('SCANNER_PORT');

export interface PaymentRequest {
  idempotencyKey: string;
  amountMinor: bigint;
  currency: string;
  /** Masked beneficiary view; real credentials are resolved inside the adapter from the secrets manager. */
  beneficiary: { name: string; last4: string; method: string };
  reference: string;
}
export interface PaymentPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  initiate(req: PaymentRequest): Promise<{ providerRef: string }>;
}
export const PAYMENT_PORT = Symbol('PAYMENT_PORT');

export interface EmailPort {
  readonly provider: string;
  send(
    to: string,
    subject: string,
    html: string,
    text: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }>;
}
export const EMAIL_PROVIDERS = Symbol('EMAIL_PROVIDERS');

export interface WhatsAppTemplateMessage {
  /** Name of the template approved in WhatsApp Business Manager (not an arbitrary string). */
  templateName: string;
  /** BCP-47-ish code the template was approved in, e.g. en, hi. */
  language: string;
  /** Positional body variables, in the order of the approved template. */
  variables: string[];
}
export interface WhatsAppPort {
  readonly provider: string;
  /** True for dev/test adapters that deliver nothing real. */
  readonly isSimulator: boolean;
  /** Free-form text: only valid inside the 24h customer-service window. Business-initiated messages must use sendTemplate. */
  send(to: string, text: string, ctx: { idempotencyKey: string }): Promise<{ providerRef: string }>;
  /** Business-initiated message. The caller MUST have verified an active opt-in for the recipient. */
  sendTemplate(
    to: string,
    msg: WhatsAppTemplateMessage,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }>;
}

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export interface PushPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  /** Public VAPID key the browser needs to subscribe (null when push is not configured). */
  readonly publicKey: string | null;
  /**
   * Sends a wake-up to the subscription. Payload-less by design: the service worker shows a generic message, so no
   * personal or financial detail ever transits the push service. Resolves { gone: true } for 404/410 (revoke it).
   */
  send(
    sub: PushSubscriptionData,
    ctx: { idempotencyKey: string; ttlSeconds?: number },
  ): Promise<{ providerRef: string; gone?: boolean }>;
}
export const PUSH_PROVIDERS = Symbol('PUSH_PROVIDERS');
export const WHATSAPP_PROVIDERS = Symbol('WHATSAPP_PROVIDERS');
export const SMS_PROVIDERS = Symbol('SMS_PROVIDERS');
