import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { APP_ENV } from '../config/config.module';
import { Env } from '../config/env';
import {
  LeadSubmissionPort,
  LeadSubmissionRequest,
  LeadSubmissionResult,
  MalwareScannerPort,
  ScanResult,
  SmsPort,
  StoragePort,
} from './ports';

/** DEV/TEST ONLY. Refuses to send in production so OTPs can never silently "succeed" without a real provider. */
@Injectable()
export class SimulatorSms implements SmsPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  readonly outbox: { to: string; text: string; at: Date }[] = [];
  private readonly seen = new Set<string>();
  private readonly log = new Logger('SimulatorSms');

  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  async send(
    to: string,
    text: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }> {
    if (this.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException('SMS provider not configured');
    if (!this.seen.has(ctx.idempotencyKey)) {
      this.seen.add(ctx.idempotencyKey);
      this.outbox.push({ to, text, at: new Date() });
      if (this.env.NODE_ENV === 'development')
        this.log.debug(`SMS to ***${to.slice(-4)} (simulator): ${text}`);
    }
    return { providerRef: `sim-${randomUUID()}` };
  }

  sendOtp(
    to: string,
    code: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }> {
    return this.send(
      to,
      `${code} is your verification code. It is valid for 5 minutes. Do not share it with anyone.`,
      ctx,
    );
  }
}

/** Behaviour is driven by `config.simulate` so failure handling can be exercised deterministically. */
@Injectable()
export class SimulatorLeadAdapter implements LeadSubmissionPort {
  readonly key = 'simulator';
  readonly isSimulator = true;
  /** idempotencyKey -> result; proves the adapter itself deduplicates retries. */
  readonly received = new Map<string, LeadSubmissionResult>();
  calls = 0;

  async submit(
    req: LeadSubmissionRequest,
    opts: { timeoutMs: number },
  ): Promise<LeadSubmissionResult> {
    this.calls++;
    const mode = String(req.config.simulate ?? 'ok');
    if (mode === 'fail') throw new Error('simulated partner outage');
    if (mode === 'timeout')
      await new Promise((_, rej) =>
        setTimeout(() => rej(new Error('simulated timeout')), Math.min(opts.timeoutMs, 50)),
      );
    const prior = this.received.get(req.idempotencyKey);
    if (prior) return prior;
    const res = { accepted: mode !== 'reject', partnerRef: `SIM-${req.leadRef}` };
    this.received.set(req.idempotencyKey, res);
    return res;
  }
}

/** DEV/TEST ONLY scanner. In production it reports UNAVAILABLE so uploads stay quarantined (fail closed). */
@Injectable()
export class SimulatorScanner implements MalwareScannerPort {
  readonly provider = 'simulator';
  constructor(@Inject(APP_ENV) private readonly env: Env) {}
  async scan(data: Buffer): Promise<ScanResult> {
    if (this.env.NODE_ENV === 'production') return 'UNAVAILABLE';
    return data.includes(Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) ? 'INFECTED' : 'CLEAN';
  }
}

/** Filesystem storage for local/dev. Production should bind an S3-compatible adapter to STORAGE_PORT. */
@Injectable()
export class LocalStorage implements StoragePort {
  private readonly root: string;
  constructor(@Inject(APP_ENV) env: Env) {
    this.root = resolve(env.STORAGE_DIR);
  }
  private path(key: string): string {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('Invalid storage key'); // path traversal guard
    return p;
  }
  async put(key: string, data: Buffer): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600 });
  }
  async putStream(key: string, data: Readable): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await pipeline(data, createWriteStream(p, { mode: 0o600 }));
  }
  get(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }
  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

import { PaymentPort, PaymentRequest } from './ports';

/** DEV/TEST ONLY. Never moves money; refuses to run in production. */
@Injectable()
export class SimulatorPayments implements PaymentPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  mode: 'ok' | 'fail' = 'ok';
  readonly initiated = new Map<string, string>();
  calls = 0;
  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  async initiate(req: PaymentRequest): Promise<{ providerRef: string }> {
    if (this.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException('Payment provider not configured');
    this.calls++;
    if (this.mode === 'fail') throw new Error('simulated provider outage');
    const prior = this.initiated.get(req.idempotencyKey);
    if (prior) return { providerRef: prior }; // provider-side idempotency
    const ref = `SIMPAY-${randomUUID()}`;
    this.initiated.set(req.idempotencyKey, ref);
    return { providerRef: ref };
  }
}
export type { PaymentRequest };

import { EmailPort, WhatsAppPort, WhatsAppTemplateMessage } from './ports';

/** DEV/TEST ONLY. Records messages in memory; refuses to "send" in production. */
export class SimulatorEmail implements EmailPort {
  readonly outbox: { to: string; subject: string; text: string }[] = [];
  mode: 'ok' | 'fail' = 'ok';
  private readonly seen = new Set<string>();
  private readonly log = new Logger('SimulatorEmail');
  constructor(
    readonly provider: string,
    private readonly env: Env,
  ) {}
  async send(
    to: string,
    subject: string,
    _html: string,
    text: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }> {
    if (this.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException('Email provider not configured');
    if (this.mode === 'fail') throw new Error(`simulated ${this.provider} outage`);
    if (!this.seen.has(ctx.idempotencyKey)) {
      this.seen.add(ctx.idempotencyKey);
      this.outbox.push({ to, subject, text });
      // Dev only (like the SMS simulator): lets out-of-process e2e tests read reset links from the API log.
      if (this.env.NODE_ENV === 'development')
        this.log.debug(`Email to ${to} (simulator): ${subject}\n${text}`);
    }
    return { providerRef: `${this.provider}-${randomUUID()}` };
  }
}

export class SimulatorWhatsApp implements WhatsAppPort {
  readonly isSimulator = true;
  readonly outbox: { to: string; text: string; template?: WhatsAppTemplateMessage }[] = [];
  mode: 'ok' | 'fail' = 'ok';
  constructor(
    readonly provider: string,
    private readonly env: Env,
  ) {}
  async send(to: string, text: string): Promise<{ providerRef: string }> {
    if (this.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException('WhatsApp provider not configured');
    if (this.mode === 'fail') throw new Error(`simulated ${this.provider} outage`);
    this.outbox.push({ to, text });
    return { providerRef: `${this.provider}-${randomUUID()}` };
  }
  async sendTemplate(to: string, msg: WhatsAppTemplateMessage): Promise<{ providerRef: string }> {
    if (this.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException('WhatsApp provider not configured');
    if (this.mode === 'fail') throw new Error(`simulated ${this.provider} outage`);
    this.outbox.push({
      to,
      text: `[template ${msg.templateName}] ${msg.variables.join(' | ')}`,
      template: msg,
    });
    return { providerRef: `${this.provider}-${randomUUID()}` };
  }
}
