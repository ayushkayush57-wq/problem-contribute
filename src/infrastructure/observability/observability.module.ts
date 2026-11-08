import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import {
  ERROR_TRACKER,
  ErrorTrackerPort,
  NoopErrorTracker,
  SentryErrorTracker,
} from './error-tracking';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

/** SENTRY_DSN unset (default) => no-op tracker: nothing leaves the process. */
export function createErrorTracker(
  env: Pick<Env, 'SENTRY_DSN' | 'SENTRY_ENVIRONMENT' | 'NODE_ENV'>,
): ErrorTrackerPort {
  return env.SENTRY_DSN
    ? new SentryErrorTracker(
        env.SENTRY_DSN,
        env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
        process.env.APP_VERSION,
      )
    : new NoopErrorTracker();
}

@Global()
@Module({
  controllers: [MetricsController],
  providers: [
    MetricsService,
    { provide: ERROR_TRACKER, inject: [APP_ENV], useFactory: createErrorTracker },
  ],
  exports: [MetricsService, ERROR_TRACKER],
})
export class ObservabilityModule {}
