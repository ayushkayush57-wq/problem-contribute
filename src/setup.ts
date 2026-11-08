import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { APP_ENV } from './config/config.module';
import { Env } from './config/env';
import { MetricsService } from './infrastructure/observability/metrics.service';
import {
  ERROR_TRACKER,
  ErrorTrackerPort,
} from './infrastructure/observability/error-tracking';
import { requestContextMiddleware } from './common/request-context';
import { installBigIntJson } from './common/utils/bigint-json';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

/** Shared by main.ts and e2e tests so tests run the real pipeline. */
export function configureApp(app: INestApplication): void {
  installBigIntJson();
  const env = app.get<Env>(APP_ENV);
  app.useLogger(app.get(Logger));
  // Behind a load balancer/CDN the real client IP comes from X-Forwarded-For; trust exactly N hops, never "all".
  if (env.TRUST_PROXY > 0)
    (app as unknown as { set: (k: string, v: unknown) => void }).set(
      'trust proxy',
      env.TRUST_PROXY,
    );
  app.use(requestContextMiddleware());
  app.use(app.get(MetricsService).middleware());
  (app as unknown as { useBodyParser: (t: string, o: object) => void }).useBodyParser('json', {
    limit: `${env.JSON_BODY_LIMIT_KB}kb`,
  });
  app.use(
    helmet({
      hsts: env.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use(cookieParser());
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.setGlobalPrefix('api', { exclude: ['r/:code', 'sitemap.xml', 'robots.txt', 'metrics'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new AllExceptionsFilter(app.get<ErrorTrackerPort>(ERROR_TRACKER)));
  app.enableShutdownHooks();

  if (env.SWAGGER_ENABLED) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Fin Marketplace API').setVersion('1').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
}
