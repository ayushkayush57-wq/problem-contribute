import 'reflect-metadata';
import './load-dev-env';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { APP_ENV } from './config/config.module';
import { Env } from './config/env';
import { configureApp } from './setup';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  configureApp(app);
  await app.listen(app.get<Env>(APP_ENV).PORT, '0.0.0.0');
}

void bootstrap();
