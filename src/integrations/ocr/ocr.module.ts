import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { readSecret, VendorHttp } from '../vendor-http';
import { HttpGenericOcr } from './ocr.http';
import { OCR_PORT, OcrPort } from './ocr.port';
import { SimulatorOcr } from './ocr.simulator';

/** The only OCR adapter selection point. Secrets come from env or a mounted file. */
export function buildOcr(env: Env): OcrPort {
  if (env.OCR_PROVIDER === 'http_generic') {
    const apiKey = readSecret(env.OCR_API_KEY, env.OCR_API_KEY_FILE);
    if (!env.OCR_BASE_URL || !apiKey) throw new Error('ocr is not fully configured');
    return new HttpGenericOcr(
      new VendorHttp({
        name: 'ocr',
        baseUrl: env.OCR_BASE_URL,
        apiKey,
        timeoutMs: env.VENDOR_HTTP_TIMEOUT_MS,
      }),
    );
  }
  return new SimulatorOcr(); // dev/test only; validateEnv rejects it in production
}

@Global()
@Module({
  providers: [{ provide: OCR_PORT, inject: [APP_ENV], useFactory: buildOcr }],
  exports: [OCR_PORT],
})
export class OcrModule {}
