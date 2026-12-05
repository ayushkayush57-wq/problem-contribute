// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- ts-node (setup scripts) does not load src/types on its own
/// <reference path="../../types/nodemailer.d.ts" />
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../config/env';
import type { EmailPort } from '../ports';

/**
 * Transactional email over an SMTP relay (Gmail app password, Zoho, Brevo, SES SMTP, ...). Selected when SMTP_HOST is
 * set. Delivery failures surface as a generic 503 so no relay detail (host, account, error text) reaches the caller;
 * the reason is logged server-side without the recipient address.
 */
export class SmtpEmail implements EmailPort {
  readonly provider = 'smtp';
  private readonly log = new Logger('SmtpEmail');
  private readonly transport: Transporter;
  private readonly from: string;

  constructor(env: Env) {
    const port = env.SMTP_PORT;
    this.transport = createTransport({
      host: env.SMTP_HOST,
      port,
      secure: env.SMTP_SECURE ?? port === 465,
      requireTLS: !(env.SMTP_SECURE ?? port === 465),
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    this.from = env.SMTP_FROM ?? env.SMTP_USER!;
  }

  async send(
    to: string,
    subject: string,
    html: string,
    text: string,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string }> {
    try {
      const info = await this.transport.sendMail({
        from: this.from,
        to,
        subject,
        html,
        text,
        headers: { 'X-Entity-Ref-ID': ctx.idempotencyKey },
      });
      return { providerRef: `smtp-${info.messageId}` };
    } catch (e) {
      this.log.error(`SMTP send failed (${ctx.idempotencyKey}): ${(e as Error).message}`);
      throw new ServiceUnavailableException('Email could not be sent');
    }
  }
}
