import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../config/config.module';
import { Env } from '../config/env';
import { HttpGenericCreditBureau } from './credit/credit.http';
import { CREDIT_BUREAU_PORT, CreditBureauPort } from './credit/credit.port';
import { SimulatorCreditBureau } from './credit/credit.simulator';
import {
  HttpAccountAggregator,
  HttpDigiLocker,
  HttpESign,
  HttpMandate,
  HttpPanVerification,
  HttpPennyDrop,
  HttpVideoKyc,
} from './kyc/kyc.http';
import {
  AA_PORT,
  DIGILOCKER_PORT,
  ESIGN_PORT,
  MANDATE_PORT,
  PAN_PORT,
  PENNY_DROP_PORT,
  VIDEO_KYC_PORT,
} from './kyc/kyc.ports';
import {
  SimulatorAccountAggregator,
  SimulatorDigiLocker,
  SimulatorESign,
  SimulatorMandate,
  SimulatorPanVerification,
  SimulatorPennyDrop,
  SimulatorVideoKyc,
} from './kyc/kyc.simulators';
import { readSecret, VendorHttp } from './vendor-http';

function client(
  name: string,
  env: Env,
  base: string | undefined,
  key: string | undefined,
  keyFile: string | undefined,
): VendorHttp {
  const apiKey = readSecret(key, keyFile);
  if (!base || !apiKey) throw new Error(`${name} is not fully configured`);
  return new VendorHttp({ name, baseUrl: base, apiKey, timeoutMs: env.VENDOR_HTTP_TIMEOUT_MS });
}

/** The only selection point for credit-bureau / KYC / AA / e-sign / e-mandate adapters. Secrets come from env or a file. */
export function buildCreditBureau(env: Env): CreditBureauPort {
  if (env.CREDIT_BUREAU_PROVIDER === 'http_generic')
    return new HttpGenericCreditBureau(
      env.CREDIT_BUREAU_NAME,
      client(
        'credit-bureau',
        env,
        env.CREDIT_BUREAU_BASE_URL,
        env.CREDIT_BUREAU_API_KEY,
        env.CREDIT_BUREAU_API_KEY_FILE,
      ),
    );
  return new SimulatorCreditBureau(env.CREDIT_BUREAU_NAME); // dev/test only; validateEnv rejects it in production
}

const kyc = (env: Env): VendorHttp =>
  client('kyc', env, env.KYC_BASE_URL, env.KYC_API_KEY, env.KYC_API_KEY_FILE);

@Global()
@Module({
  providers: [
    { provide: CREDIT_BUREAU_PORT, inject: [APP_ENV], useFactory: buildCreditBureau },
    {
      provide: DIGILOCKER_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.KYC_PROVIDER === 'http_generic'
          ? new HttpDigiLocker(kyc(env))
          : new SimulatorDigiLocker(env.PUBLIC_BASE_URL),
    },
    {
      provide: PAN_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.KYC_PROVIDER === 'http_generic'
          ? new HttpPanVerification(kyc(env))
          : new SimulatorPanVerification(),
    },
    {
      provide: VIDEO_KYC_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.KYC_PROVIDER === 'http_generic'
          ? new HttpVideoKyc(kyc(env))
          : new SimulatorVideoKyc(env.PUBLIC_BASE_URL),
    },
    {
      provide: PENNY_DROP_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.KYC_PROVIDER === 'http_generic'
          ? new HttpPennyDrop(kyc(env))
          : new SimulatorPennyDrop(),
    },
    {
      provide: AA_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.AA_PROVIDER === 'http_generic'
          ? new HttpAccountAggregator(
              client('aa', env, env.AA_BASE_URL, env.AA_API_KEY, env.AA_API_KEY_FILE),
            )
          : new SimulatorAccountAggregator(env.PUBLIC_BASE_URL),
    },
    {
      provide: ESIGN_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.ESIGN_PROVIDER === 'http_generic'
          ? new HttpESign(
              client('esign', env, env.ESIGN_BASE_URL, env.ESIGN_API_KEY, env.ESIGN_API_KEY_FILE),
            )
          : new SimulatorESign(env.PUBLIC_BASE_URL),
    },
    {
      provide: MANDATE_PORT,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.MANDATE_PROVIDER === 'http_generic'
          ? new HttpMandate(
              client(
                'mandate',
                env,
                env.MANDATE_BASE_URL,
                env.MANDATE_API_KEY,
                env.MANDATE_API_KEY_FILE,
              ),
            )
          : new SimulatorMandate(env.PUBLIC_BASE_URL),
    },
  ],
  exports: [
    CREDIT_BUREAU_PORT,
    DIGILOCKER_PORT,
    PAN_PORT,
    VIDEO_KYC_PORT,
    PENNY_DROP_PORT,
    AA_PORT,
    ESIGN_PORT,
    MANDATE_PORT,
  ],
})
export class VendorPortsModule {}
