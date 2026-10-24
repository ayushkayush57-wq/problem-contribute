import { Module } from '@nestjs/common';
import { CommissionsModule } from '../commissions/commissions.module';
import {
  PaymentsWebhookController,
  PayoutsAdminController,
  PortalPayoutsController,
} from './payouts.controller';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [CommissionsModule],
  controllers: [PortalPayoutsController, PayoutsAdminController, PaymentsWebhookController],
  providers: [PayoutsService],
  exports: [PayoutsService],
})
export class PayoutsModule {}
