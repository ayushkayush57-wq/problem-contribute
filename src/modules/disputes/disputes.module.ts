import { Module } from '@nestjs/common';
import { AdminDisputesController, PortalDisputesController } from './disputes.controller';
import { DisputesService } from './disputes.service';

@Module({
  controllers: [PortalDisputesController, AdminDisputesController],
  providers: [DisputesService],
})
export class DisputesModule {}
