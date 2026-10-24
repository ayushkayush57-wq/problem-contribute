import { Global, Module } from '@nestjs/common';
import { RolesController } from './roles.controller';
import { AccessControlService } from './access-control.service';

@Global()
@Module({
  controllers: [RolesController],
  providers: [AccessControlService],
  exports: [AccessControlService],
})
export class AccessControlModule {}
