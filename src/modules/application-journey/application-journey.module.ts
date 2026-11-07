import { Module } from '@nestjs/common';
import {
  JourneyAdminController,
  JourneyConsentController,
  JourneyController,
} from './journey.controller';
import { JourneyService } from './journey.service';
import { JourneyWebhookController, JourneyWebhookService } from './journey-webhook';

@Module({
  controllers: [
    JourneyConsentController,
    JourneyController,
    JourneyAdminController,
    JourneyWebhookController,
  ],
  providers: [JourneyService, JourneyWebhookService],
  exports: [JourneyService],
})
export class ApplicationJourneyModule {}
