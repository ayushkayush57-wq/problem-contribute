import { Module } from '@nestjs/common';
import { EventsService } from './events.service';
import { ExperimentsService } from './experiments.service';
import { EventsController, ProductAnalyticsAdminController } from './product-analytics.controller';

/** E16 basics: privacy-safe event intake, funnel aggregates and experiments. */
@Module({
  controllers: [EventsController, ProductAnalyticsAdminController],
  providers: [EventsService, ExperimentsService],
  exports: [EventsService],
})
export class ProductAnalyticsModule {}
