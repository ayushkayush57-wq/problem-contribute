import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { AttributionService } from './attribution.service';
import { ClickBuffer } from './click-buffer.service';
import { ConversionsService } from './conversions.service';
import {
  ConversionsAdminController,
  PortalController,
  RedirectController,
} from './tracking.controller';
import { TrackingService } from './tracking.service';

@Module({
  imports: [CampaignsModule],
  controllers: [RedirectController, PortalController, ConversionsAdminController],
  providers: [TrackingService, ClickBuffer, ConversionsService, AttributionService],
  exports: [TrackingService, ConversionsService, ClickBuffer],
})
export class TrackingModule {}
