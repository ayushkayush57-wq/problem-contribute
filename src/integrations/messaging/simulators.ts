import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PushPort, PushSubscriptionData } from '../ports';

/** DEV/TEST ONLY. Records pushes in memory; refuses to run in production. Every record is marked simulated. */
@Injectable()
export class SimulatorPush implements PushPort {
  readonly provider = 'sim-push';
  readonly isSimulator = true;
  /** Dev-only well-known sample key so the UI can exercise the subscribe flow; it has no private half here. */
  readonly publicKey =
    'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
  mode: 'ok' | 'fail' | 'gone' = 'ok';
  readonly outbox: { endpointHost: string; simulated: true; idempotencyKey: string }[] = [];
  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  async send(
    sub: PushSubscriptionData,
    ctx: { idempotencyKey: string },
  ): Promise<{ providerRef: string; gone?: boolean }> {
    if (this.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException('Push provider not configured');
    if (this.mode === 'fail') throw new Error('simulated push outage');
    if (this.mode === 'gone') return { providerRef: 'gone', gone: true };
    this.outbox.push({
      endpointHost: new URL(sub.endpoint).host,
      simulated: true,
      idempotencyKey: ctx.idempotencyKey,
    });
    return { providerRef: `sim-push-${randomUUID()}` };
  }
}

/** Disabled channel: the orchestrator sees it as unavailable and falls back. Production default when nothing is configured. */
export class NullPush implements PushPort {
  readonly provider = 'push-disabled';
  readonly isSimulator = false;
  readonly publicKey = null;
  send(): Promise<{ providerRef: string }> {
    return Promise.reject(new ServiceUnavailableException('Push is not configured'));
  }
}

/** Disabled WhatsApp: reports unavailable. */
export class NullWhatsApp {
  readonly provider = 'whatsapp-disabled';
  readonly isSimulator = false;
  send(): Promise<{ providerRef: string }> {
    return Promise.reject(new ServiceUnavailableException('WhatsApp is not configured'));
  }
  sendTemplate(): Promise<{ providerRef: string }> {
    return Promise.reject(new ServiceUnavailableException('WhatsApp is not configured'));
  }
}
