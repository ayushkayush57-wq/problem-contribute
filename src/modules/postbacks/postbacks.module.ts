import { Module } from '@nestjs/common';
import { PortalExtrasController } from './portal-extras.controller';
import { PostbackService } from './postbacks.service';

/** E13 extensions: server-to-server postbacks, time-series report and creative library for publishers. */
@Module({
  controllers: [PortalExtrasController],
  providers: [PostbackService],
  exports: [PostbackService],
})
export class PostbacksModule {}
