import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

/**
 * Dedicated background worker: same code and DB, no HTTP listener.
 * Runs the job poller (partner delivery, notifications, rollups, scheduled publishing, exports...).
 * Scale it independently of the API; jobs are claimed with SKIP LOCKED so any number of workers is safe.
 */
async function bootstrap(): Promise<void> {
  process.env.WORKER_ENABLED = 'true';
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  app.get(Logger).log('worker started');
}

void bootstrap();
