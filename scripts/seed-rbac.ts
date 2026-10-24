import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { AccessControlService } from '../src/modules/access-control/access-control.service';

void (async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  await app.get(AccessControlService).seedSystemRoles();
  console.log('system roles and permissions synced');
  await app.close();
})();
