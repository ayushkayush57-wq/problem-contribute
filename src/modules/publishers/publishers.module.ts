import { Module } from '@nestjs/common';
import { PortalAuthController, PublishersAdminController } from './publishers.controller';
import { PublishersService } from './publishers.service';

@Module({
  controllers: [PortalAuthController, PublishersAdminController],
  providers: [PublishersService],
  exports: [PublishersService],
})
export class PublishersModule {}
