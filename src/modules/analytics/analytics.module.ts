import { Module } from '@nestjs/common';
import { OpsService } from '../ops/ops.service';
import { TrackingModule } from '../tracking/tracking.module';
import { AnalyticsController } from './analytics.controller';
import { ReportsService } from './reports.service';
import { RollupService } from './rollup.service';

@Module({
  imports: [TrackingModule],
  controllers: [AnalyticsController],
  providers: [RollupService, ReportsService, OpsService],
  exports: [RollupService, ReportsService, OpsService],
})
export class AnalyticsModule {}
