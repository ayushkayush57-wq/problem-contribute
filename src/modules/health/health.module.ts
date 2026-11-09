import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { HealthDetailsController } from './health-details.controller';
import { HealthController } from './health.controller';

@Module({ imports: [AnalyticsModule], controllers: [HealthController, HealthDetailsController] })
export class HealthModule {}
