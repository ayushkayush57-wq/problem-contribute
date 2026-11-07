import { Global, Module } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import {
  EMAIL_PROVIDERS,
  LeadSubmissionPort,
  PAYMENT_PORT,
  SMS_PROVIDERS,
  SmsPort,
  WHATSAPP_PROVIDERS,
  SCANNER_PORT,
  SMS_PORT,
  STORAGE_PORT,
} from './ports';
import {
  LocalStorage,
  SimulatorLeadAdapter,
  SimulatorPayments,
  SimulatorScanner,
  SimulatorEmail,
  SimulatorSms,
  SimulatorWhatsApp,
} from './simulators';
import { APP_ENV } from '../config/config.module';
import { Env } from '../config/env';
import { Msg91Sms } from './sms/msg91.sms';
import {
  QUOTE_ADAPTERS,
  VEHICLE_LOOKUP_PORT,
  type InsuranceQuotePort,
} from './insurance-quotes/types';
import { QuoteAdapterRegistry } from './insurance-quotes/registry';
import {
  SimulatorQuoteAdapter,
  SimulatorVehicleLookup,
} from './insurance-quotes/simulator.adapter';
import { GenericHttpQuoteAdapter, envSecretResolver } from './insurance-quotes/http.adapter';

/** The only SMS adapter selection point. Credentials come from the environment or a mounted secret file, never from code/DB. */
export function buildSmsProviders(env: Env, simulator: SimulatorSms): SmsPort[] {
  if (env.SMS_PROVIDER === 'msg91') {
    const authKey = env.MSG91_AUTH_KEY_FILE
      ? readFileSync(env.MSG91_AUTH_KEY_FILE, 'utf8').trim()
      : env.MSG91_AUTH_KEY;
    if (!authKey || !env.MSG91_OTP_TEMPLATE_ID) throw new Error('MSG91 is not fully configured');
    return [
      new Msg91Sms({
        authKey,
        otpTemplateId: env.MSG91_OTP_TEMPLATE_ID,
        otpVariable: env.MSG91_OTP_VARIABLE,
        genericTemplateId: env.MSG91_GENERIC_TEMPLATE_ID,
        genericVariable: env.MSG91_GENERIC_VARIABLE,
        baseUrl: env.MSG91_BASE_URL,
        timeoutMs: env.SMS_HTTP_TIMEOUT_MS,
      }),
    ];
  }
  return [simulator]; // dev/test only; validateEnv rejects this in production
}

export const LEAD_ADAPTERS = Symbol('LEAD_ADAPTERS');

@Global()
@Module({
  providers: [
    SimulatorSms,
    SimulatorLeadAdapter,
    SimulatorScanner,
    SimulatorPayments,
    LocalStorage,
    {
      provide: SMS_PORT,
      inject: [SMS_PROVIDERS],
      useFactory: (chain: SmsPort[]) => chain[0]!,
    },
    { provide: PAYMENT_PORT, useExisting: SimulatorPayments },
    { provide: SCANNER_PORT, useExisting: SimulatorScanner },
    { provide: STORAGE_PORT, useExisting: LocalStorage },
    // Provider chains are ordered: first success wins, the next one is the fallback.
    {
      provide: EMAIL_PROVIDERS,
      inject: [APP_ENV],
      useFactory: (env: Env) => [
        new SimulatorEmail('sim-email-primary', env),
        new SimulatorEmail('sim-email-backup', env),
      ],
    },
    {
      provide: WHATSAPP_PROVIDERS,
      inject: [APP_ENV],
      useFactory: (env: Env) => [new SimulatorWhatsApp('sim-wa-primary', env)],
    },
    {
      provide: SMS_PROVIDERS,
      inject: [APP_ENV, SimulatorSms],
      useFactory: buildSmsProviders,
    },
    // Insurance quote engine: simulator (dev/test only) + production-shaped generic HTTP adapter.
    {
      provide: QUOTE_ADAPTERS,
      useFactory: () => [
        new SimulatorQuoteAdapter(),
        new GenericHttpQuoteAdapter({ resolveSecret: envSecretResolver() }),
      ],
    },
    {
      provide: QuoteAdapterRegistry,
      inject: [QUOTE_ADAPTERS, APP_ENV],
      useFactory: (adapters: InsuranceQuotePort[], env: Env) =>
        new QuoteAdapterRegistry(
          adapters,
          env.INSURANCE_QUOTE_ADAPTERS === 'simulator',
          env.NODE_ENV === 'production',
        ),
    },
    { provide: VEHICLE_LOOKUP_PORT, useFactory: () => new SimulatorVehicleLookup() },
    {
      provide: LEAD_ADAPTERS,
      useFactory: (sim: SimulatorLeadAdapter): LeadSubmissionPort[] => [sim],
      inject: [SimulatorLeadAdapter],
    },
  ],
  exports: [
    EMAIL_PROVIDERS,
    WHATSAPP_PROVIDERS,
    SMS_PROVIDERS,
    PAYMENT_PORT,
    SimulatorPayments,
    SMS_PORT,
    SCANNER_PORT,
    STORAGE_PORT,
    LEAD_ADAPTERS,
    QUOTE_ADAPTERS,
    QuoteAdapterRegistry,
    VEHICLE_LOOKUP_PORT,
    SimulatorSms,
    SimulatorLeadAdapter,
  ],
})
export class IntegrationsModule {}
